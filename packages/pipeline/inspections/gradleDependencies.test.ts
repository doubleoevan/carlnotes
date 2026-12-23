// biome-ignore-all lint/suspicious/noTemplateCurlyInString: a Gradle file writes its properties this way
import { afterEach, beforeEach, expect, test } from "bun:test"
import {
	CATALOG_LINES,
	GUAVA,
	INEXACT_VERSION,
	JACKSON,
	readGradleBuild,
	toVersionLines,
} from "./gradleBuildTestFixtures"
import { restoreMavenCentral, stubMavenCentral } from "./mavenCentralTestFixtures"
import type { PackageRegistryStub } from "./packageRegistryTestFixtures"

let registryStub: PackageRegistryStub
beforeEach(() => {
	registryStub = stubMavenCentral()
})
afterEach(restoreMavenCentral)

test("both DSLs give the same packages from each notation, with a catalog version at its catalog line", async () => {
	const groovyProject = await readGradleBuild({
		"gradle/libs.versions.toml": CATALOG_LINES,
		"build.gradle": [
			"dependencies {",
			"    implementation 'com.mysql:mysql-connector-j:8.0.33'",
			"    api group: 'org.apache.commons', name: 'commons-lang3', version: '3.17.0'",
			"    implementation libs.jackson.databind",
			"    implementation libs.bundles.utilities",
			"}",
		],
	})
	const kotlinProject = await readGradleBuild({
		"gradle/libs.versions.toml": CATALOG_LINES,
		"build.gradle.kts": [
			"dependencies {",
			'    implementation("com.mysql:mysql-connector-j:8.0.33")',
			'    api(group = "org.apache.commons", name = "commons-lang3", version = "3.17.0")',
			"    implementation(libs.jackson.databind)",
			"    implementation(libs.bundles.utilities)",
			"}",
		],
	})
	const toExpectedLines = (buildPath: string): Record<string, string> => ({
		". com.mysql:mysql-connector-j": `8.0.33? at ${buildPath}:2`,
		". org.apache.commons:commons-lang3": `3.17.0? at ${buildPath}:3`,
		[`. ${JACKSON}`]: "2.19.0? at gradle/libs.versions.toml:2",
		[`. ${GUAVA}`]: "33.4.0-jre? at gradle/libs.versions.toml:6",
		". commons-io:commons-io": "2.19.0? at gradle/libs.versions.toml:7",
	})
	expect(toVersionLines(groovyProject)).toEqual(toExpectedLines("build.gradle"))
	expect(toVersionLines(kotlinProject)).toEqual(toExpectedLines("build.gradle.kts"))
	expect(registryStub.requestedUrls).toEqual([])
})

test("a constant decides a version from the project's file, gradle.properties or the root file", async () => {
	const gradleDependencies = await readGradleBuild({
		"settings.gradle.kts": ['include(":api")'],
		"gradle.properties": ["# versions", "guavaVersion=33.4.0-jre", "jacksonVersion = 2.17.0"],
		"build.gradle.kts": ['extra["langVersion"] = "3.17.0"', 'extra["jacksonVersion"] = "2.19.1"'],
		"api/build.gradle.kts": [
			'val ioVersion = "2.19.0"',
			"dependencies {",
			'    implementation("com.google.guava:guava:$guavaVersion")',
			'    implementation("org.apache.commons:commons-lang3:${rootProject.extra["langVersion"]}")',
			'    implementation("commons-io:commons-io:$ioVersion")',
			'    implementation("com.fasterxml.jackson.core:jackson-databind:$jacksonVersion!!")',
			"}",
		],
	})
	expect(gradleDependencies.packageCoverageGaps).toEqual([])
	expect(toVersionLines(gradleDependencies)).toEqual({
		[`api ${GUAVA}`]: "33.4.0-jre? at gradle.properties:2",
		"api org.apache.commons:commons-lang3": "3.17.0? at build.gradle.kts:1",
		"api commons-io:commons-io": "2.19.0? at api/build.gradle.kts:1",
		// Gradle sets the properties file's value on the project itself
		[`api ${JACKSON}`]: "2.17.0? at gradle.properties:3",
	})
	expect(gradleDependencies.dependencies.get(`maven:api:${GUAVA}`)).toMatchObject({
		packageManager: "gradle",
		buildRootFolder: ".",
		workspaceCheckCommands: ["gradle build"],
		hasGradleLock: false,
	})
})

test("a computed name and a version that Gradle chooses are gaps, and a test or processor package is none", async () => {
	const { dependencies, packageCoverageGaps } = await readGradleBuild({
		"settings.gradle": ["include ':api'"],
		gradlew: ["#!/bin/sh"],
		"api/build.gradle": [
			"dependencies {",
			"    implementation toCoordinate('kettle')",
			"    implementation 'com.google.guava:guava:latest.release'",
			"    implementation 'com.fasterxml.jackson.core:jackson-databind:2.+'",
			"    implementation project(':domain')",
			"    implementation libs.kettle",
			"    testImplementation 'junit:junit:4.13.2'",
			"    annotationProcessor 'org.projectlombok:lombok:1.18.38'",
			"    kapt 'org.mapstruct:mapstruct-processor:1.6.3'",
			"    ksp 'com.squareup.moshi:moshi-kotlin-codegen:1.15.2'",
			"}",
		],
	})
	expect(dependencies.size).toBe(0)
	const filePath = "api/build.gradle"
	expect(packageCoverageGaps).toEqual([
		{ filePath, packageCoverageReason: "Line 2: Couldn’t resolve the name of this dependency." },
		{ filePath, packageCoverageReason: "Line 6: Couldn’t resolve the name of this dependency." },
		{ packageName: GUAVA, filePath, packageCoverageReason: `Line 3: ${INEXACT_VERSION}` },
		{ packageName: JACKSON, filePath, packageCoverageReason: `Line 4: ${INEXACT_VERSION}` },
	])
})

test("a subprojects block gives its plugins, BOMs and packages to the projects below the root", async () => {
	const gradleDependencies = await readGradleBuild({
		"settings.gradle.kts": ['include("api")'],
		"build.gradle.kts": [
			"subprojects {",
			'    apply(plugin = "io.spring.dependency-management")',
			"    dependencyManagement {",
			'        imports { mavenBom("com.fasterxml.jackson:jackson-bom:2.19.1") }',
			"    }",
			'    dependencies { "implementation"("com.fasterxml.jackson.core:jackson-databind") }',
			"}",
			'dependencies { implementation("com.fasterxml.jackson.core:jackson-databind") }',
		],
		"api/build.gradle.kts": ['dependencies { api("com.fasterxml.jackson.core:jackson-databind") }'],
	})
	expect(toVersionLines(gradleDependencies)).toEqual({
		[`. ${JACKSON}`]: "2.19.1? at build.gradle.kts:4",
		". com.fasterxml.jackson:jackson-bom": "2.19.1? at build.gradle.kts:4",
		[`api ${JACKSON}`]: "2.19.1? at build.gradle.kts:4",
	})
	// the block does not reach the root project
	expect(gradleDependencies.packageCoverageGaps).toEqual([
		{
			packageName: JACKSON,
			filePath: "build.gradle.kts",
			packageCoverageReason: `Line 8: ${INEXACT_VERSION}`,
		},
	])
})

test("a bundle that two rows name adds each library once", async () => {
	const { dependencies, packageCoverageGaps } = await readGradleBuild({
		"gradle/libs.versions.toml": CATALOG_LINES,
		"build.gradle.kts": [
			"dependencies {",
			"    implementation(libs.bundles.utilities)",
			"    api(libs.bundles.utilities)",
			"}",
		],
	})
	expect(packageCoverageGaps).toEqual([])
	expect([...dependencies.keys()]).toEqual([`maven:.:${GUAVA}`, "maven:.:commons-io:commons-io"])
})

test("a long line of spaces in gradle.properties hides no property", async () => {
	const gradleDependencies = await readGradleBuild({
		"build.gradle": ['dependencies { implementation "com.google.guava:guava:$guavaVersion" }'],
		"gradle.properties": [`${" ".repeat(900_000)}x${" ".repeat(900_000)}`, "guavaVersion = 33.4.0-jre"],
	})
	expect(toVersionLines(gradleDependencies)).toEqual({ [`. ${GUAVA}`]: "33.4.0-jre? at gradle.properties:2" })
})

test("a repository past the package limit keeps the packages before it and reports each later file", async () => {
	// every project adds the same 10,000 libraries
	const libraryNumbers = Array.from({ length: 10_000 }, (_library, i) => i)
	const projectPaths = Array.from({ length: 52 }, (_project, i) => `project-${i + 10}/build.gradle`)
	const { dependencies, packageCoverageGaps } = await readGradleBuild({
		"settings.gradle": [""],
		"gradle/libs.versions.toml": [
			"[libraries]",
			...libraryNumbers.map((i) => `kettle-${i} = "com.acme:kettle-${i}:1.0"`),
			"[bundles]",
			`kettles = [${libraryNumbers.map((i) => `"kettle-${i}"`).join(", ")}]`,
		],
		...Object.fromEntries(projectPaths.map((path) => [path, ["dependencies { implementation libs.bundles.kettles }"]])),
	})
	expect(dependencies.size).toBe(500_000)
	expect(packageCoverageGaps).toEqual(
		projectPaths.slice(50).map((filePath) => ({
			filePath,
			packageCoverageReason:
				"The build files of this repository list more packages and properties than Carl reads, so Carl stopped before the rest.",
		})),
	)
})

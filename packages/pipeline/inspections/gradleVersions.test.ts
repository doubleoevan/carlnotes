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

const SPRING_BOOT_BOM = "org.springframework.boot:spring-boot-dependencies"

let registryStub: PackageRegistryStub
beforeEach(() => {
	registryStub = stubMavenCentral()
})
afterEach(restoreMavenCentral)

test("a lock confirms the installed version from the runtime and then the compile classpath", async () => {
	const gradleDependencies = await readGradleBuild({
		"build.gradle.kts": [
			"dependencies {",
			'    implementation("com.fasterxml.jackson.core:jackson-databind:2.19.0")',
			'    compileOnly("com.google.guava:guava:33.4.0-jre")',
			'    implementation("commons-io:commons-io:2.19.0")',
			"}",
		],
		"gradle.lockfile": [
			"# This is a Gradle generated file for dependency locking.",
			`${JACKSON}:2.17.0=testRuntimeClasspath`,
			`${JACKSON}:2.19.1=compileClasspath`,
			`${JACKSON}:2.19.2=runtimeClasspath`,
			`${GUAVA}:33.8.0-jre=testCompileClasspath, compileClasspath`,
			"commons-io:commons-io:2.22.0=testRuntimeClasspath",
			"empty=annotationProcessor",
		],
	})
	expect(toVersionLines(gradleDependencies)).toEqual({
		[`. ${JACKSON}`]: "2.19.2 at build.gradle.kts:2",
		[`. ${GUAVA}`]: "33.8.0-jre at build.gradle.kts:3",
		// a test classpath confirms nothing
		". commons-io:commons-io": "2.19.0? at build.gradle.kts:4",
	})
	expect(gradleDependencies.dependencies.get(`maven:.:${JACKSON}`)?.hasGradleLock).toBe(true)
})

test("Android variants confirm a version only if they agree", async () => {
	const { dependencies, packageCoverageGaps } = await readGradleBuild({
		"app/build.gradle.kts": [
			"dependencies {",
			'    implementation("com.fasterxml.jackson.core:jackson-databind:2.19.0")',
			'    implementation("com.google.guava:guava:33.4.0-jre")',
			"}",
		],
		"app/gradle.lockfile": [
			`${JACKSON}:2.19.2=debugRuntimeClasspath,releaseRuntimeClasspath`,
			`${GUAVA}:33.4.0-jre=debugRuntimeClasspath`,
			`${GUAVA}:33.8.0-jre=releaseRuntimeClasspath`,
		],
	})
	expect(toVersionLines({ dependencies })).toEqual({
		[`app ${JACKSON}`]: "2.19.2 at app/build.gradle.kts:2",
	})
	expect(packageCoverageGaps).toEqual([
		{
			packageName: GUAVA,
			filePath: "app/build.gradle.kts",
			packageCoverageReason: "Line 3: The lockfile holds different versions of this package for different variants.",
		},
	])
})

test("the Spring dependency management plugin manages versions with the build's own properties", async () => {
	const springBuild = [
		"plugins {",
		"    alias(libs.plugins.spring.boot)",
		"    alias(libs.plugins.spring.dependencies)",
		"}",
		'extra["jackson-bom.version"] = "2.19.1"',
		"dependencies {",
		'    implementation("org.springframework.boot:spring-boot-starter-web")',
		'    implementation("com.fasterxml.jackson.core:jackson-databind")',
		"}",
	]
	const gradleDependencies = await readGradleBuild({
		"gradle/libs.versions.toml": CATALOG_LINES,
		"build.gradle.kts": springBuild,
	})
	expect(gradleDependencies.packageCoverageGaps).toEqual([])
	expect(toVersionLines(gradleDependencies)).toEqual({
		// the plugin's version in the catalog decides what Spring Boot manages
		". org.springframework.boot:spring-boot-starter-web": "3.5.0? at gradle/libs.versions.toml:3",
		[`. ${JACKSON}`]: "2.19.1? at build.gradle.kts:5",
		[`. ${SPRING_BOOT_BOM}`]: "3.5.0? at gradle/libs.versions.toml:3",
	})
	expect(gradleDependencies.dependencies.get(`maven:.:${JACKSON}`)?.versionManager).toEqual({
		managerKind: "bom",
		packageName: "com.fasterxml.jackson:jackson-bom",
		packageVersion: "2.19.1",
	})
	expect(gradleDependencies.dependencies.get(`maven:.:${SPRING_BOOT_BOM}`)?.isParentOrBom).toBe(true)

	// the last BOM that manages a package decides, and bomProperty changes the BOM that it is set for
	const laterBom = await readGradleBuild({
		"gradle/libs.versions.toml": CATALOG_LINES,
		"build.gradle.kts": [
			...springBuild,
			"dependencyManagement {",
			"    imports {",
			'        mavenBom("com.fasterxml.jackson:jackson-bom:2.19.0")',
			"    }",
			"}",
		],
	})
	expect(toVersionLines(laterBom)[`. ${JACKSON}`]).toBe("2.19.0? at build.gradle.kts:12")
})

test("Gradle's own platform reads the published BOM and no property of the build", async () => {
	const gradleDependencies = await readGradleBuild({
		"gradle.properties": ["jackson-bom.version=2.19.1"],
		"build.gradle.kts": [
			'plugins { id("org.springframework.boot") version "3.5.0" }',
			"dependencies {",
			"    implementation(platform(SpringBootPlugin.BOM_COORDINATES))",
			'    implementation("com.fasterxml.jackson.core:jackson-databind")',
			"}",
		],
	})
	expect(gradleDependencies.packageCoverageGaps).toEqual([])
	expect(toVersionLines(gradleDependencies)).toEqual({
		[`. ${JACKSON}`]: "2.19.0? at build.gradle.kts:1",
		[`. ${SPRING_BOOT_BOM}`]: "3.5.0? at build.gradle.kts:1",
	})
})

test("a version of the build file wins over a BOM, and the highest of a constraint and a platform is declared", async () => {
	const managedBuild = await readGradleBuild({
		"build.gradle": [
			"dependencyManagement {",
			"    imports { mavenBom 'com.fasterxml.jackson:jackson-bom:2.19.1' }",
			"    dependencies { dependency 'com.fasterxml.jackson.core:jackson-databind:2.17.0' }",
			"}",
			"dependencies { implementation 'com.fasterxml.jackson.core:jackson-databind' }",
		],
	})
	expect(toVersionLines(managedBuild)[`. ${JACKSON}`]).toBe("2.17.0? at build.gradle:3")

	// each asks for a version, so Gradle takes the highest
	for (const [constraintVersion, expectedVersion] of [
		["2.17.0", "2.19.0? at build.gradle:2"],
		["2.19.1", "2.19.1? at build.gradle:3"],
	]) {
		const platformBuild = await readGradleBuild({
			"build.gradle": [
				"dependencies {",
				"    implementation platform('com.fasterxml.jackson:jackson-bom:2.19.0')",
				`    constraints { implementation 'com.fasterxml.jackson.core:jackson-databind:${constraintVersion}' }`,
				"    implementation 'com.fasterxml.jackson.core:jackson-databind'",
				"}",
			],
		})
		expect(toVersionLines(platformBuild)[`. ${JACKSON}`]).toBe(expectedVersion ?? "")
	}
})

test("an enforced platform decides a version that other platforms and constraints ask for", async () => {
	const gradleDependencies = await readGradleBuild({
		"build.gradle": [
			"dependencies {",
			"    implementation platform('com.fasterxml.jackson:jackson-bom:2.19.1')",
			"    implementation enforcedPlatform('com.fasterxml.jackson:jackson-bom:2.19.0')",
			"    constraints { implementation 'com.fasterxml.jackson.core:jackson-databind:2.19.2' }",
			"    constraints { implementation 'com.google.guava:guava:33.4.0-jre' }",
			"    implementation 'com.fasterxml.jackson.core:jackson-databind'",
			"    implementation 'com.google.guava:guava'",
			"}",
		],
	})

	// check that both versions are known and that the enforced one wins
	expect(gradleDependencies.packageCoverageGaps).toEqual([])
	expect(toVersionLines(gradleDependencies)).toMatchObject({
		[`. ${JACKSON}`]: "2.19.0? at build.gradle:3",
		// the platform names no Guava, so the constraint still decides it
		[`. ${GUAVA}`]: "33.4.0-jre? at build.gradle:5",
	})
})

test("the highest version that a package's own rows and its constraints ask for is declared", async () => {
	const gradleDependencies = await readGradleBuild({
		"build.gradle": [
			"dependencies {",
			"    implementation 'com.fasterxml.jackson.core:jackson-databind:2.17.0'",
			"    runtimeOnly 'com.fasterxml.jackson.core:jackson-databind:2.19.0'",
			"    implementation 'com.google.guava:guava:33.4.0-jre'",
			"    implementation 'commons-io:commons-io:2.22.0'",
			"    implementation 'org.apache.commons:commons-lang3'",
			"    runtimeOnly 'org.apache.commons:commons-lang3:3.17.0'",
			"    constraints {",
			"        implementation 'com.google.guava:guava:33.8.0-jre'",
			"        implementation 'commons-io:commons-io:2.19.0'",
			"        testImplementation 'commons-io:commons-io:2.23.0'",
			"    }",
			"    implementation 'com.google.code.gson:gson:2.10'",
			"    runtimeOnly 'com.google.code.gson:gson:2.+'",
			"}",
		],
	})
	// the open version could be the highest one
	expect(gradleDependencies.packageCoverageGaps).toEqual([
		{
			packageName: "com.google.code.gson:gson",
			filePath: "build.gradle",
			packageCoverageReason: "Line 13: The build files don’t name one exact version of this package.",
		},
	])
	// a constraint on the test configuration raises nothing
	expect(toVersionLines(gradleDependencies)).toEqual({
		[`. ${JACKSON}`]: "2.19.0? at build.gradle:3",
		[`. ${GUAVA}`]: "33.8.0-jre? at build.gradle:9",
		". commons-io:commons-io": "2.22.0? at build.gradle:5",
		". org.apache.commons:commons-lang3": "3.17.0? at build.gradle:7",
	})
})

test("a project decides the version and the Java release of a package that the root file adds to it", async () => {
	const gradleDependencies = await readGradleBuild({
		"settings.gradle": ["include 'api', 'jobs', 'web', 'worker'"],
		"build.gradle": [
			"subprojects {",
			"    dependencies { implementation 'com.fasterxml.jackson.core:jackson-databind:2.17.0' }",
			"}",
		],
		// the lock, a constraint, a row of the project's own and a toolchain each change the package
		"api/build.gradle": ["dependencies { }"],
		"api/gradle.lockfile": [`${JACKSON}:2.19.2=runtimeClasspath`],
		"jobs/build.gradle": [
			"dependencies {",
			"    constraints { implementation 'com.fasterxml.jackson.core:jackson-databind:2.19.1' }",
			"}",
		],
		"web/build.gradle": ["dependencies { runtimeOnly 'com.fasterxml.jackson.core:jackson-databind:2.15.0' }"],
		"worker/build.gradle": ["java { toolchain { languageVersion = JavaLanguageVersion.of(21) } }"],
		"tools/build.gradle": ["dependencies { }"],
	})
	expect(gradleDependencies.packageCoverageGaps).toEqual([])
	expect(toVersionLines(gradleDependencies)).toEqual({
		[`. ${JACKSON}`]: "2.17.0? at build.gradle:2",
		[`api ${JACKSON}`]: "2.19.2 at build.gradle:2",
		[`jobs ${JACKSON}`]: "2.19.1? at jobs/build.gradle:2",
		[`web ${JACKSON}`]: "2.17.0? at build.gradle:2",
		[`worker ${JACKSON}`]: "2.17.0? at build.gradle:2",
	})
	expect(gradleDependencies.dependencies.get(`maven:worker:${JACKSON}`)?.javaRelease).toBe(21)
})

test("a platform that cannot be read leaves only the packages unknown that nothing else names", async () => {
	const { dependencies, packageCoverageGaps } = await readGradleBuild({
		"build.gradle": [
			"dependencies {",
			"    implementation platform('androidx.compose:compose-bom:2025.05.00')",
			"    implementation platform('com.fasterxml.jackson:jackson-bom:2.19.0')",
			"    constraints { implementation 'com.google.guava:guava:33.4.0-jre' }",
			"    implementation 'androidx.compose.ui:ui'",
			"    implementation 'com.fasterxml.jackson.core:jackson-databind'",
			"    implementation 'com.google.guava:guava'",
			"}",
		],
	})

	// the other platform and the constraint still name a version each
	expect(toVersionLines({ dependencies })).toMatchObject({
		[`. ${JACKSON}`]: "2.19.0? at build.gradle:3",
		[`. ${GUAVA}`]: "33.4.0-jre? at build.gradle:4",
	})
	expect(packageCoverageGaps).toMatchObject([
		{
			packageName: "androidx.compose.ui:ui",
			filePath: "build.gradle",
			packageCoverageReason: expect.stringContaining("Couldn’t read androidx.compose:compose-bom 2025.05.00."),
		},
	])
})

test("a root file that applies no plugin still sets its version for the projects below", async () => {
	const { dependencies, packageCoverageGaps } = await readGradleBuild({
		"settings.gradle.kts": ['include("api", "worker")'],
		"build.gradle.kts": ['plugins { id("org.springframework.boot") version "3.5.0" apply false }'],
		"api/build.gradle.kts": [
			'plugins { id("org.springframework.boot") }',
			"dependencies { implementation(platform(SpringBootPlugin.BOM_COORDINATES)) }",
		],
		"worker/build.gradle.kts": [
			'plugins { id("org.springframework.boot") version "3.4.5" }',
			"dependencies { implementation(platform(SpringBootPlugin.BOM_COORDINATES)) }",
		],
	})
	expect(packageCoverageGaps).toEqual([])
	expect(toVersionLines({ dependencies })).toMatchObject({
		[`. ${SPRING_BOOT_BOM}`]: "3.5.0? at build.gradle.kts:1",
		[`worker ${SPRING_BOOT_BOM}`]: "3.4.5? at worker/build.gradle.kts:1",
	})
})

test("an unknown Spring Boot version leaves only the versions that it manages unknown", async () => {
	const { dependencies, packageCoverageGaps } = await readGradleBuild({
		"build.gradle.kts": [
			'plugins { id("org.springframework.boot"); id("io.spring.dependency-management") }',
			"dependencies {",
			'    implementation("org.springframework.boot:spring-boot-starter-web")',
			'    implementation("com.google.guava:guava:33.4.0-jre")',
			"}",
		],
	})
	expect([...dependencies.keys()]).toEqual([`maven:.:${GUAVA}`])
	expect(packageCoverageGaps).toEqual([
		{
			packageName: "org.springframework.boot:spring-boot-starter-web",
			filePath: "build.gradle.kts",
			packageCoverageReason: `Line 3: Couldn’t resolve the version of ${SPRING_BOOT_BOM}.`,
		},
		{ packageName: SPRING_BOOT_BOM, filePath: "build.gradle.kts", packageCoverageReason: `Line 1: ${INEXACT_VERSION}` },
	])
})

test("a private repository names no BOM to Maven Central without proof, and a lock still confirms its versions", async () => {
	const { dependencies, packageCoverageGaps } = await readGradleBuild(
		{
			"build.gradle.kts": [
				"dependencies {",
				'    implementation(platform("com.fasterxml.jackson:jackson-bom:2.19.0-acme-1"))',
				'    implementation("com.fasterxml.jackson.core:jackson-databind")',
				'    implementation("com.google.guava:guava")',
				"}",
			],
			"gradle.lockfile": [`${GUAVA}:33.4.0-jre=runtimeClasspath`],
		},
		{ isRepositoryPublic: false },
	)
	expect(registryStub.requestedUrls).toEqual([])
	expect(dependencies.get(`maven:.:${GUAVA}`)).toMatchObject({
		installedPackageVersion: "33.4.0-jre",
		declarationLine: 4,
	})
	expect(packageCoverageGaps).toEqual([
		{
			packageName: JACKSON,
			filePath: "build.gradle.kts",
			packageCoverageReason:
				"Line 3: Couldn’t read com.fasterxml.jackson:jackson-bom 2.19.0-acme-1. Carl skipped the Maven Central lookup because he couldn’t confirm this package version was public.",
		},
	])
})

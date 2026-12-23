import { afterEach, beforeEach, expect, test } from "bun:test"
import { INEXACT_VERSION } from "./gradleBuildTestFixtures"
import { readGradleDependencies } from "./gradleDependencies"
import { bindJvmCallSites } from "./jvmCallSites"
import type { JvmDependencies } from "./jvmDependencyRows"
import { createMavenCentralReader } from "./mavenCentralReader"
import { restoreMavenCentral, stubMavenCentral } from "./mavenCentralTestFixtures"
import { readMavenDependencies } from "./mavenDependencies"
import { readTestSource } from "./sourceReadTestFixtures"

beforeEach(() => {
	stubMavenCentral()
})
afterEach(restoreMavenCentral)

// read a build, bind the uses of its source and name each package's call sites
async function bindBuild(
	textByPath: Record<string, string>,
	unreadPaths: string[] = [],
): Promise<{ jvmDependencies: JvmDependencies; callSites: Record<string, string[]>; incompletePackages: string[] }> {
	const files = new Map(Object.entries(textByPath))
	const packageUsage = readTestSource(files, "upgrades")
	const readBuild = [...files.keys()].some((path) => path.endsWith("pom.xml"))
		? readMavenDependencies
		: readGradleDependencies
	const jvmDependencies = await readBuild({
		files,
		packageManifests: packageUsage.packageManifests,
		mavenCentralReader: createMavenCentralReader({ isRepositoryPublic: true }),
	})
	bindJvmCallSites({ files, packageUsage: { ...packageUsage, unreadPaths }, jvmDependencies })

	// keep the packages with at least one call site
	const dependencies = [...jvmDependencies.dependencies]
	return {
		jvmDependencies,
		callSites: Object.fromEntries(
			dependencies
				.filter(([, { packageCallSites }]) => packageCallSites.length > 0)
				.map(([dependencyKey, { packageCallSites }]) => [
					dependencyKey,
					packageCallSites.map(
						({ filePath, line, symbolName, api: apiName }) => `${filePath}:${line} ${symbolName} ${apiName}`,
					),
				]),
		),
		incompletePackages: dependencies
			.filter(([, { isPackageCallCoverageIncomplete }]) => isPackageCallCoverageIncomplete)
			.map(([dependencyKey]) => dependencyKey),
	}
}

function toMavenPom(coordinateTexts: string[], pomElements = ""): string {
	const dependencyElements = coordinateTexts.map((coordinateText) => {
		const [groupId, artifactId, packageVersion] = coordinateText.split(":")
		return `<dependency><groupId>${groupId}</groupId><artifactId>${artifactId}</artifactId><version>${packageVersion}</version></dependency>`
	})
	return `<project>${pomElements}<dependencies>${dependencyElements.join("\n")}</dependencies></project>`
}

function toGradleBuild(coordinateTexts: string[]): string {
	return `dependencies {\n${coordinateTexts.map((coordinateText) => `    implementation("${coordinateText}")`).join("\n")}\n}`
}

const mapperText = [
	"package com.acme.orders;",
	"import com.fasterxml.jackson.databind.ObjectMapper;",
	"class OrderReader {",
	"  private final ObjectMapper objectMapper = new ObjectMapper();",
	"  Order read(String text) throws Exception { return objectMapper.readValue(text, Order.class); }",
	"}",
	"class Order {}",
].join("\n")

test("a use binds to the package of its own workspace in Java and Kotlin", async () => {
	const mavenBuild = await bindBuild({
		"pom.xml": toMavenPom(["com.fasterxml.jackson.core:jackson-databind:2.19.0", "com.google.guava:guava:33.4.0-jre"]),
		"src/main/java/com/acme/orders/OrderReader.java": mapperText,
	})
	expect(mavenBuild.callSites).toEqual({
		"maven:.:com.fasterxml.jackson.core:jackson-databind": [
			"src/main/java/com/acme/orders/OrderReader.java:4 ObjectMapper ObjectMapper",
			"src/main/java/com/acme/orders/OrderReader.java:5 ObjectMapper.readValue readValue",
		],
	})
	expect(mavenBuild.incompletePackages).toEqual([])

	// a Kotlin function of a package and an extension function on a text bind as a class does
	const gradleBuild = await bindBuild({
		"build.gradle.kts": toGradleBuild([
			"org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2",
			"com.squareup.okhttp3:okhttp:4.12.0",
		]),
		"src/main/kotlin/com/acme/orders/Poller.kt": [
			"package com.acme.orders",
			"import kotlinx.coroutines.delay",
			"import okhttp3.MediaType.Companion.toMediaType",
			"suspend fun poll() {",
			"    delay(100)",
			'    "application/json".toMediaType()',
			"}",
		].join("\n"),
	})
	expect(gradleBuild.callSites).toEqual({
		"maven:.:org.jetbrains.kotlinx:kotlinx-coroutines-core": [
			"src/main/kotlin/com/acme/orders/Poller.kt:5 delay delay",
		],
		"maven:.:com.squareup.okhttp3:okhttp": ["src/main/kotlin/com/acme/orders/Poller.kt:6 toMediaType toMediaType"],
	})
})

test("a shared group, a starter and a package outside the table bind nothing", async () => {
	const { callSites, incompletePackages } = await bindBuild({
		"build.gradle": toGradleBuild([
			"org.apache.commons:commons-lang3:3.17.0",
			"org.springframework.boot:spring-boot-starter-web:3.5.0",
			"com.acme:kettle:1.0.0",
		]),
		"src/main/java/com/acme/orders/Application.java": [
			"package com.acme.orders;",
			"import com.acme.kettle.Kettle;",
			"import java.io.File;",
			"import org.apache.commons.io.FileUtils;",
			"import org.springframework.boot.SpringApplication;",
			"class Application {",
			"  static void main(String[] arguments) throws Exception {",
			"    SpringApplication.run(Application.class, arguments);",
			"    FileUtils.deleteDirectory(new File(arguments[0]));",
			"    new Kettle().boil();",
			"  }",
			"}",
		].join("\n"),
	})
	expect(callSites).toEqual({})
	expect(incompletePackages).toEqual([
		"maven:.:org.springframework.boot:spring-boot-starter-web",
		"maven:.:com.acme:kettle",
	])
})

test("two declared artifacts that can hold one package leave the use unknown", async () => {
	const clientText = [
		"package com.acme.orders;",
		"import com.openai.client.OpenAIClient;",
		"import com.openai.client.okhttp.OpenAIOkHttpClient;",
		"class Models {",
		"  private final OpenAIClient client = OpenAIOkHttpClient.fromEnv();",
		"}",
	].join("\n")
	const clientPath = "src/main/java/com/acme/orders/Models.java"
	const oneArtifact = await bindBuild({
		"build.gradle": toGradleBuild(["com.openai:openai-java:5.10.0"]),
		[clientPath]: clientText,
	})
	expect(oneArtifact.callSites).toEqual({
		"maven:.:com.openai:openai-java": [`${clientPath}:5 OpenAIOkHttpClient.fromEnv fromEnv`],
	})
	const twoArtifacts = await bindBuild({
		"build.gradle": toGradleBuild(["com.openai:openai-java:5.10.0", "com.openai:openai-java-bedrock:5.10.0"]),
		[clientPath]: clientText,
	})
	expect(twoArtifacts.callSites).toEqual({})
	expect(twoArtifacts.incompletePackages).toEqual([
		"maven:.:com.openai:openai-java",
		"maven:.:com.openai:openai-java-bedrock",
	])

	// the version of the second artifact is unknown, so only the first one has a row
	const unknownVersion = await bindBuild({
		"build.gradle": toGradleBuild(["com.openai:openai-java:5.10.0", "com.openai:openai-java-bedrock:[5.10,)"]),
		[clientPath]: clientText,
	})
	expect(unknownVersion.callSites).toEqual({})
	expect(unknownVersion.incompletePackages).toEqual(["maven:.:com.openai:openai-java"])
})

test("a module binds a use to its parent's dependency, and a sibling folder's package stays out of reach", async () => {
	const parentElement =
		"<parent><groupId>com.acme</groupId><artifactId>orders</artifactId><version>1.0</version></parent>"
	const ownName = (artifactId: string): string => `<artifactId>${artifactId}</artifactId>`
	const { callSites } = await bindBuild({
		"pom.xml": toMavenPom(
			["com.fasterxml.jackson.core:jackson-databind:2.19.0"],
			`<groupId>com.acme</groupId>${ownName("orders")}<version>1.0</version>`,
		),
		"api/pom.xml": toMavenPom([], `${parentElement}${ownName("api")}`),
		"api/src/main/java/com/acme/orders/OrderReader.java": mapperText,
		"tools/pom.xml": toMavenPom([], `<groupId>com.acme</groupId>${ownName("tools")}<version>1.0</version>`),
		"tools/src/main/java/com/acme/tools/OrderReader.java": mapperText.replace("com.acme.orders", "com.acme.tools"),
	})
	expect(callSites).toEqual({
		"maven:.:com.fasterxml.jackson.core:jackson-databind": [
			"api/src/main/java/com/acme/orders/OrderReader.java:4 ObjectMapper ObjectMapper",
			"api/src/main/java/com/acme/orders/OrderReader.java:5 ObjectMapper.readValue readValue",
		],
	})
})

test("a use binds to the version that its own module sets for an inherited package", async () => {
	const readerPath = "api/src/main/java/com/acme/orders/OrderReader.java"
	const { jvmDependencies, callSites } = await bindBuild({
		"settings.gradle": "include 'api', 'web'",
		"build.gradle":
			"subprojects { dependencies { implementation 'com.fasterxml.jackson.core:jackson-databind:2.17.0' } }",
		"api/build.gradle":
			"dependencies { constraints { implementation 'com.fasterxml.jackson.core:jackson-databind:2.19.1' } }",
		[readerPath]: mapperText,
		"web/build.gradle": "",
		[readerPath.replace("api/", "web/")]: mapperText,
	})
	const apiPackage = "maven:api:com.fasterxml.jackson.core:jackson-databind"
	expect(jvmDependencies.dependencies.get(apiPackage)?.installedPackageVersion).toBe("2.19.1")
	expect(callSites).toEqual({
		[apiPackage]: [`${readerPath}:4 ObjectMapper ObjectMapper`, `${readerPath}:5 ObjectMapper.readValue readValue`],
		"maven:.:com.fasterxml.jackson.core:jackson-databind": [
			"web/src/main/java/com/acme/orders/OrderReader.java:4 ObjectMapper ObjectMapper",
			"web/src/main/java/com/acme/orders/OrderReader.java:5 ObjectMapper.readValue readValue",
		],
	})
})

test("a use binds to no version above if its own module leaves the version unknown", async () => {
	const readerPath = "api/src/main/java/com/acme/orders/OrderReader.java"
	const packageName = "com.fasterxml.jackson.core:jackson-databind"
	const toJacksonProperty = (jacksonVersion: string): string =>
		`<properties><jackson.version>${jacksonVersion}</jackson.version></properties>`
	const mavenBuild = await bindBuild({
		"pom.xml": toMavenPom(
			[`${packageName}:\${jackson.version}`],
			`<groupId>com.acme</groupId><artifactId>orders</artifactId><version>1.0</version>${toJacksonProperty("2.17.0")}`,
		),
		"api/pom.xml": toMavenPom(
			[],
			`<parent><groupId>com.acme</groupId><artifactId>orders</artifactId><version>1.0</version></parent><artifactId>api</artifactId>${toJacksonProperty("[2.19,)")}`,
		),
		[readerPath]: mapperText,
	})
	expect(mavenBuild.callSites).toEqual({})
	const { packageCoverageGaps } = mavenBuild.jvmDependencies
	expect(packageCoverageGaps).toEqual([
		{ packageName, filePath: "api/pom.xml", packageCoverageReason: INEXACT_VERSION },
	])

	// two variants of a Gradle project resolve different versions
	const lockText = ["2.18.0=debugRuntimeClasspath", "2.19.0=releaseRuntimeClasspath"]
		.map((lockEntry) => `${packageName}:${lockEntry}`)
		.join("\n")
	const gradleBuild = await bindBuild({
		"settings.gradle": "include 'api'",
		"build.gradle": `subprojects { dependencies { implementation '${packageName}:2.17.0' } }`,
		"api/build.gradle": "",
		"api/gradle.lockfile": lockText,
		[readerPath]: mapperText,
	})
	expect(gradleBuild.callSites).toEqual({})
	expect(gradleBuild.jvmDependencies.packageCoverageGaps).toMatchObject([{ packageName, filePath: "api/build.gradle" }])
})

test("a Gradle project binds a use to a block of the root file and never to the root project's own package", async () => {
	const readerPath = "api/src/main/java/com/acme/orders/OrderReader.java"
	const settingsFiles = { "settings.gradle": "include 'api'", "api/build.gradle": "", [readerPath]: mapperText }
	const dependencyBlock = "dependencies { implementation 'com.fasterxml.jackson.core:jackson-databind:2.19.0' }"
	const inheritedBuild = await bindBuild({
		...settingsFiles,
		"build.gradle": `subprojects {\n    ${dependencyBlock}\n}`,
	})
	expect(inheritedBuild.callSites["maven:.:com.fasterxml.jackson.core:jackson-databind"]).toHaveLength(2)

	// the root project's own package is on no other project's classpath
	const rootAlone = await bindBuild({ ...settingsFiles, "build.gradle": dependencyBlock })
	expect(rootAlone.callSites).toEqual({})

	// a block that passes another package on shares nothing else
	const guavaBlock = "subprojects { dependencies { implementation 'com.google.guava:guava:33.4.0-jre' } }"
	const rootBeside = await bindBuild({ ...settingsFiles, "build.gradle": `${guavaBlock}\n${dependencyBlock}` })
	expect([...rootBeside.jvmDependencies.dependencies.keys()]).toEqual([
		"maven:.:com.fasterxml.jackson.core:jackson-databind",
		"maven:.:com.google.guava:guava",
	])
	expect(rootBeside.callSites).toEqual({})
})

test("an unread file leaves the uses of every package of its workspace unknown", async () => {
	const { jvmDependencies, incompletePackages } = await bindBuild(
		{
			"api/pom.xml": toMavenPom(["com.google.guava:guava:33.4.0-jre"]),
			"api/src/main/java/com/acme/Broken.java": "class Broken {}",
			"worker/pom.xml": toMavenPom(["com.google.guava:guava:33.4.0-jre"]),
		},
		["api/src/main/java/com/acme/Broken.java", "web/src/app.ts"],
	)
	expect(incompletePackages).toEqual(["maven:api:com.google.guava:guava"])
	expect(jvmDependencies.packageCoverageGaps).toEqual([
		{
			filePath: "api/src/main/java/com/acme/Broken.java",
			packageCoverageReason: "Couldn’t parse this file to check package usage.",
		},
	])
})

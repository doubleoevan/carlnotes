import { afterEach, expect, test } from "bun:test"
import { runWithoutBackoff } from "./goModuleTestFixtures"
import { restoreMavenCentral, stubMavenCentral } from "./mavenCentralTestFixtures"
import { readMavenRelease, readMavenVersions, readRequiredJavaRelease, toMavenPackageName } from "./mavenRegistry"
import { PackageRegistryError } from "./packageRegistryFetch"

const MAVEN_CENTRAL = "https://repo1.maven.org/maven2"
const jacksonCoordinate = { groupId: "com.fasterxml.jackson.core", artifactId: "jackson-databind", version: "2.19.0" }

afterEach(restoreMavenCentral)

test("reads the listed versions of an artifact", async () => {
	const registryStub = stubMavenCentral()
	expect(await readMavenVersions({ groupId: "mysql", artifactId: "mysql-connector-java" })).toEqual([
		"8.0.30",
		"8.0.31",
		"8.0.32",
		"8.0.33",
	])
	expect(registryStub.requestedUrls).toEqual([`${MAVEN_CENTRAL}/mysql/mysql-connector-java/maven-metadata.xml`])
	expect(toMavenPackageName(jacksonCoordinate)).toBe("com.fasterxml.jackson.core:jackson-databind")
})

test("reads a published POM with its publish time, and reads it from Maven Central once", async () => {
	const registryStub = stubMavenCentral()
	const { mavenPom, publishedAt } = await readMavenRelease(jacksonCoordinate)
	const pomUrl = `${MAVEN_CENTRAL}/com/fasterxml/jackson/core/jackson-databind/2.19.0/jackson-databind-2.19.0.pom`
	expect(publishedAt).toBe("2025-04-24T23:41:58.000Z")
	expect(mavenPom).toEqual({
		manifestKind: "mavenPom",
		path: pomUrl,
		...jacksonCoordinate,
		packaging: "jar",
		parent: { groupId: "com.fasterxml.jackson", artifactId: "jackson-base", version: "2.19.0", line: 1 },
		modules: [],
		properties: [],
		dependencies: [],
		managedDependencies: [],
		sourceRepository: {
			url: "https://github.com/FasterXML/jackson-databind",
			connection: "scm:git:git@github.com:FasterXML/jackson-databind.git",
			tag: "jackson-databind-2.19.0",
		},
	})

	// the second read sends nothing
	await readMavenRelease(jacksonCoordinate)
	expect(registryStub.requestedUrls).toEqual([pomUrl])
})

test("reads the BOM imports, the managed entries and the properties of a published BOM", async () => {
	stubMavenCentral()
	const { mavenPom } = await readMavenRelease({
		groupId: "org.springframework.boot",
		artifactId: "spring-boot-dependencies",
		version: "3.5.0",
	})
	expect(mavenPom.managedDependencies.filter(({ scope: mavenScope }) => mavenScope === "import")).toHaveLength(44)
	expect(mavenPom.managedDependencies.find(({ artifactId }) => artifactId === "jackson-bom")).toEqual({
		groupId: "com.fasterxml.jackson",
		artifactId: "jackson-bom",
		// biome-ignore lint/suspicious/noTemplateCurlyInString: a Maven property, not an interpolation
		version: "${jackson-bom.version}",
		type: "pom",
		scope: "import",
		line: 1,
	})
	expect(mavenPom.properties).toContainEqual({ name: "jackson-bom.version", value: "2.19.0", line: 1 })
})

test("reads the relocation of an artifact that moved", async () => {
	stubMavenCentral()
	const mysqlArtifact = { groupId: "mysql", artifactId: "mysql-connector-java" }
	expect((await readMavenRelease({ ...mysqlArtifact, version: "8.0.30" })).mavenPom.relocation).toBeUndefined()
	expect((await readMavenRelease({ ...mysqlArtifact, version: "8.0.33" })).mavenPom.relocation).toEqual({
		groupId: "com.mysql",
		artifactId: "mysql-connector-j",
	})
})

test("reads the Java release that a version needs", async () => {
	stubMavenCentral({
		javaRequirements: { "com.acme:two-variants:1.0": [17, "11"] },
		toFailureResponse: (url) => (url.includes("no-variants") ? Response.json({ formatVersion: "1.1" }) : undefined),
	})
	const readRequirement = (packageName: string, packageVersion: string): Promise<number | undefined> => {
		const [groupId = "", artifactId = ""] = packageName.split(":")
		return readRequiredJavaRelease({ groupId, artifactId, version: packageVersion })
	}
	// Guava names the release as text and Spring Boot names it as a number
	expect(await readRequirement("com.google.guava:guava", "33.4.0-jre")).toBe(8)
	expect(await readRequirement("org.springframework.boot:spring-boot-starter-web", "3.5.0")).toBe(17)
	// a build on Java 11 can use the earlier variant
	expect(await readRequirement("com.acme:two-variants", "1.0")).toBe(11)

	// Jackson's module file names no Java release, one module file lists no variants and Commons IO publishes none
	expect(await readRequirement("com.fasterxml.jackson.core:jackson-databind", "2.19.0")).toBeUndefined()
	expect(await readRequirement("com.acme:no-variants", "1.0")).toBeUndefined()
	expect(await readRequirement("commons-io:commons-io", "2.19.0")).toBeUndefined()
})

test("a response with no Last-Modified header leaves the publish time unknown", async () => {
	stubMavenCentral({ stubPoms: { "com.acme:kettle:1.0": { artifactId: "kettle" } } })
	const { publishedAt } = await readMavenRelease({ groupId: "com.acme", artifactId: "kettle", version: "1.0" })
	expect(publishedAt).toBeUndefined()
})

test("a package that Maven Central does not list fails at once", async () => {
	const registryStub = stubMavenCentral()
	const missingRead = readMavenVersions({ groupId: "com.acme", artifactId: "kettle" })
	expect(await missingRead.catch((error) => error)).toEqual(new PackageRegistryError(404))
	expect(registryStub.requestedUrls).toHaveLength(1)
})

test("a limited request is sent again, and a package that stays limited fails with its own status", async () => {
	stubMavenCentral({
		toFailureResponse: (url, requestCount) =>
			url.includes("guava") || requestCount === 1
				? new Response("limited", { status: 429, headers: { "Retry-After": "0" } })
				: undefined,
	})
	await runWithoutBackoff(async () => {
		expect((await readMavenRelease(jacksonCoordinate)).mavenPom.artifactId).toBe("jackson-databind")
		const limitedRead = readMavenVersions({ groupId: "com.google.guava", artifactId: "guava" })
		expect(await limitedRead.catch((error) => error)).toEqual(new PackageRegistryError(429))
	})
})

test("the retry waits as long as Retry-After says", async () => {
	stubMavenCentral({
		toFailureResponse: (_url, requestCount) =>
			requestCount === 1 ? new Response("limited", { status: 429, headers: { "Retry-After": "2" } }) : undefined,
	})
	const startedAt = performance.now()
	await runWithoutBackoff(() => readMavenRelease(jacksonCoordinate))
	expect(performance.now() - startedAt).toBeGreaterThanOrEqual(1_990)
})

test.each([
	{ groupId: "com/acme", artifactId: "kettle", version: "1.0" },
	{ groupId: "com..acme", artifactId: "kettle", version: "1.0" },
	{ groupId: "com.acme", artifactId: "../kettle", version: "1.0" },
	{ groupId: "com.acme", artifactId: ".", version: "1.0" },
	{ groupId: "com.acme", artifactId: "kettle", version: "1.0/../2.0" },
	{ groupId: "com.acme", artifactId: "kettle", version: ".." },
	{ groupId: "com.acme", artifactId: "kettle", version: "1.0 beta" },
	// biome-ignore lint/suspicious/noTemplateCurlyInString: a Maven property, not an interpolation
	{ groupId: "com.acme", artifactId: "kettle", version: "${revision}" },
	// biome-ignore lint/suspicious/noTemplateCurlyInString: a Maven property, not an interpolation
	{ groupId: "${project.groupId}", artifactId: "kettle", version: "1.0" },
])("a coordinate that is no plain name sends nothing: %o", async (mavenCoordinate) => {
	const registryStub = stubMavenCentral()
	expect(await readMavenRelease(mavenCoordinate).catch((error) => error)).toBeInstanceOf(Error)
	expect(registryStub.requestedUrls).toEqual([])
})

test.each([
	["a document type", '<!DOCTYPE metadata [<!ENTITY a "b">]><metadata/>'],
	["an element that never closes", "<metadata><versioning>"],
	["a page that is no version list", "<html><body>Maintenance</body></html>"],
])("a response with %s gives no versions", async (_label, documentText) => {
	stubMavenCentral({ toFailureResponse: () => new Response(documentText) })
	const unreadableRead = readMavenVersions({ groupId: "com.google.guava", artifactId: "guava" })
	const readError = await unreadableRead.catch((error) => error)
	expect(["SyntaxError", "ZodError"]).toContain(readError.name)
})

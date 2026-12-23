import { afterEach, expect, test } from "bun:test"
import { runWithoutBackoff } from "./goModuleTestFixtures"
import { createMavenCentralReader } from "./mavenCentralReader"
import { restoreMavenCentral, stubMavenCentral } from "./mavenCentralTestFixtures"

const UNCONFIRMED = {
	packageCoverageReason:
		"Carl skipped the Maven Central lookup because he couldn’t confirm this package version was public.",
}
const jacksonCoordinate = { groupId: "com.fasterxml.jackson.core", artifactId: "jackson-databind", version: "2.19.0" }
const jacksonBom = { groupId: "com.fasterxml.jackson", artifactId: "jackson-bom", version: "2.19.0" }
const guavaCoordinate = { groupId: "com.google.guava", artifactId: "guava", version: "33.4.0-jre" }
const commonsIo = { groupId: "commons-io", artifactId: "commons-io", version: "2.19.0" }
const mysqlCoordinate = { groupId: "mysql", artifactId: "mysql-connector-java", version: "8.0.30" }

afterEach(restoreMavenCentral)

test("a private repository sends nothing for a coordinate with no proof", async () => {
	const registryStub = stubMavenCentral()
	const privateReader = createMavenCentralReader({ isRepositoryPublic: false })
	expect(await privateReader.readVersions(jacksonCoordinate)).toEqual(UNCONFIRMED)
	expect(await privateReader.readRelease(jacksonCoordinate)).toEqual(UNCONFIRMED)
	expect(await privateReader.readJavaRequirement(jacksonCoordinate)).toEqual(UNCONFIRMED)
	expect(registryStub.requestedUrls).toEqual([])
})

test("a public repository's read proves the versions that Maven Central returned and no other version", async () => {
	const registryStub = stubMavenCentral()
	const publicReader = createMavenCentralReader({ isRepositoryPublic: true })
	await publicReader.readVersions(jacksonCoordinate)
	await publicReader.readRelease(jacksonBom)

	// the listed versions and the BOM that was read are public
	const requestCount = registryStub.requestedUrls.length
	const privateReader = createMavenCentralReader({ isRepositoryPublic: false })
	expect(await privateReader.readVersions(jacksonCoordinate)).toHaveProperty("mavenDocument")
	expect(await privateReader.readRelease({ ...jacksonCoordinate, version: "2.19.1" })).toHaveProperty("mavenDocument")
	expect(registryStub.requestedUrls).toHaveLength(requestCount + 2)

	// a company's own build of a public version sends nothing
	expect(await privateReader.readRelease({ ...jacksonBom, version: "2.19.0-acme-1" })).toEqual(UNCONFIRMED)
	expect(await privateReader.readRelease({ ...jacksonCoordinate, version: "2.19.0-acme-1" })).toEqual(UNCONFIRMED)
	expect(registryStub.requestedUrls).toHaveLength(requestCount + 2)
})

test("a private repository's read proves nothing for the next one", async () => {
	stubMavenCentral()
	const publicReader = createMavenCentralReader({ isRepositoryPublic: true })
	await publicReader.readRelease(jacksonCoordinate)

	// Maven Central lists 2.19.1 in a response to a private repository
	const privateReader = createMavenCentralReader({ isRepositoryPublic: false })
	expect(await privateReader.readVersions(jacksonCoordinate)).toHaveProperty("mavenDocument")
	expect(await privateReader.readRelease({ ...jacksonCoordinate, version: "2.19.1" })).toEqual(UNCONFIRMED)
})

test.each([true, false])("Google's Maven libraries send nothing, public repository %p", async (isRepositoryPublic) => {
	const registryStub = stubMavenCentral()
	const centralReader = createMavenCentralReader({ isRepositoryPublic })
	for (const googleCoordinate of [
		{ groupId: "androidx.core", artifactId: "core-ktx", version: "1.16.0" },
		{ groupId: "com.google.android.material", artifactId: "material", version: "1.12.0" },
	]) {
		expect(await centralReader.readVersions(googleCoordinate)).toEqual({
			packageCoverageReason:
				"Carl skipped this package because it’s published on Google’s Maven repository, which Tech Stack doesn’t read.",
		})
	}
	expect(registryStub.requestedUrls).toEqual([])
})

test("another Google group is looked up", async () => {
	stubMavenCentral()
	const centralReader = createMavenCentralReader({ isRepositoryPublic: true })
	expect(await centralReader.readVersions(guavaCoordinate)).toEqual({
		mavenDocument: ["33.4.0-jre", "33.8.0-android", "33.8.0-jre"],
	})
})

test("a registry that stays down is asked once and gives every later package the same reason", async () => {
	const registryStub = stubMavenCentral({ toFailureResponse: () => new Response("down", { status: 503 }) })
	const outageRead = { packageCoverageReason: "Couldn’t read the package metadata from Maven Central." }
	await runWithoutBackoff(async () => {
		const centralReader = createMavenCentralReader({ isRepositoryPublic: true })
		expect(await centralReader.readVersions(jacksonCoordinate)).toEqual(outageRead)

		// no later read sends a request
		const requestCount = registryStub.requestedUrls.length
		expect(await centralReader.readVersions(guavaCoordinate)).toEqual(outageRead)
		expect(await centralReader.readRelease(commonsIo)).toEqual(outageRead)
		expect(registryStub.requestedUrls).toHaveLength(requestCount)
	})
})

test("a missing package and one limited package leave the registry open for the next package", async () => {
	stubMavenCentral({
		toFailureResponse: (url) =>
			url.includes("jackson") ? new Response("limited", { status: 429, headers: { "Retry-After": "120" } }) : undefined,
	})
	await runWithoutBackoff(async () => {
		const centralReader = createMavenCentralReader({ isRepositoryPublic: true })
		expect(
			await centralReader.readVersions({ ...jacksonCoordinate, groupId: "com.acme", artifactId: "kettle" }),
		).toEqual({
			packageCoverageReason: "Maven Central did not list this package.",
		})
		expect(await centralReader.readVersions(jacksonCoordinate)).toEqual({
			packageCoverageReason: "Maven Central limited requests for this package.",
		})
		expect(await centralReader.readVersions(guavaCoordinate)).toHaveProperty("mavenDocument")
	})
})

test("three limited packages in a row end the requests of an Inspection", async () => {
	const registryStub = stubMavenCentral({
		toFailureResponse: () => new Response("limited", { status: 429, headers: { "Retry-After": "120" } }),
	})
	const limitedRead = { packageCoverageReason: "Maven Central limited requests for this package." }
	await runWithoutBackoff(async () => {
		const centralReader = createMavenCentralReader({ isRepositoryPublic: true })
		// two reads of one package count once
		for (const mavenCoordinate of [
			jacksonCoordinate,
			{ ...jacksonCoordinate, version: "2.19.1" },
			guavaCoordinate,
			commonsIo,
		]) {
			expect(await centralReader.readRelease(mavenCoordinate)).toEqual(limitedRead)
		}
		const requestCount = registryStub.requestedUrls.length
		expect(await centralReader.readRelease(mysqlCoordinate)).toEqual(limitedRead)
		expect(registryStub.requestedUrls).toHaveLength(requestCount)
	})
})

test("no request has a credential or a header of its own", async () => {
	const registryStub = stubMavenCentral()
	const centralReader = createMavenCentralReader({ isRepositoryPublic: true })
	await centralReader.readVersions(jacksonCoordinate)
	await centralReader.readRelease(jacksonCoordinate)
	await centralReader.readJavaRequirement(jacksonCoordinate)
	expect(registryStub.requestHeaders.map((requestHeaders) => [...requestHeaders])).toEqual([[], [], []])
})

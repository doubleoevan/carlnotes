import { afterEach, expect, test } from "bun:test"
import { runWithoutBackoff } from "./goModuleTestFixtures"
import { createMavenCentralReader } from "./mavenCentralReader"
import { restoreMavenCentral, stubMavenCentral } from "./mavenCentralTestFixtures"
import { createMavenEvidenceReader } from "./mavenPackageEvidence"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"

const AS_OF = new Date("2026-12-20T00:00:00Z")
const CENTRAL = "https://repo1.maven.org/maven2/"

type EvidenceRead = {
	releaseEvidence: PackageReleaseEvidence
	requestedUrls: string[]
}

afterEach(restoreMavenCentral)

// read the evidence of one installed package with the recorded releases and those that a test adds
async function readEvidence(
	coordinateText: string,
	stubOptions: Parameters<typeof stubMavenCentral>[0] = {},
	isRepositoryPublic = true,
): Promise<EvidenceRead> {
	const registryStub = stubMavenCentral(stubOptions)
	const mavenCentralReader = createMavenCentralReader({ isRepositoryPublic })
	const [groupId = "", artifactId = "", packageVersion = ""] = coordinateText.split(":")
	const evidenceRead = await createMavenEvidenceReader({ mavenCentralReader, asOf: AS_OF })({
		groupId,
		artifactId,
		version: packageVersion,
	})
	if ("packageCoverageReason" in evidenceRead) {
		throw new Error(evidenceRead.packageCoverageReason)
	}
	return { ...evidenceRead, requestedUrls: registryStub.requestedUrls }
}

function toRelease(
	tagName: string,
	releaseBody = "- Add `readTree()`",
): {
	tagName: string
	publishedAt: string
	body: string
} {
	return { tagName, publishedAt: "2026-12-14T00:00:00Z", body: releaseBody }
}

function toNotedVersions({ changes: releaseChanges }: PackageReleaseEvidence): string[] {
	return releaseChanges.map(({ version: releaseVersion }) => releaseVersion)
}

test("the tag that a version's POM names gives the notes of the release", async () => {
	const { releaseEvidence, requestedUrls } = await readEvidence("com.fasterxml.jackson.core:jackson-databind:2.19.0", {
		repositories: {
			"FasterXML/jackson-databind": {
				releases: [
					toRelease("jackson-databind-2.23.1"),
					toRelease("jackson-databind-2.19.1"),
					toRelease("site-2.23.1"),
				],
			},
		},
	})
	expect(toNotedVersions(releaseEvidence)).toEqual(["2.19.1", "2.23.1"])
	expect(releaseEvidence).toMatchObject({
		ecosystem: "maven",
		latestStablePackageVersion: "2.23.1",
		packageRepositoryUrl: "https://github.com/FasterXML/jackson-databind",
		url: "https://central.sonatype.com/artifact/com.fasterxml.jackson.core/jackson-databind",
		publishedAtByPackageVersion: { "2.19.1": "2025-06-14T01:13:55.000Z", "2.23.1": "2026-12-13T03:51:14.000Z" },
	})

	// its module file names no Java release, so the requirement stays unknown with no gap
	expect(releaseEvidence.packageMetadataByVersion["2.23.1"]?.engines).toBeUndefined()
	expect(releaseEvidence.packageCoverageReasons).toBeUndefined()
	expect(requestedUrls.filter((url) => url.endsWith("maven-metadata.xml"))).toHaveLength(1)
})

test("a tag that differs from the POM's own tag and names no artifact gives no notes", async () => {
	const { releaseEvidence } = await readEvidence("com.acme:kettle:1.0.0", {
		versionLists: { "com.acme:kettle": ["1.0.0", "1.1.0", "1.2.0"] },
		stubPoms: {
			"com.acme:kettle:1.1.0": { scm: { url: "https://github.com/acme/kettle", tag: "release_1.1.0" } },
			"com.acme:kettle:1.2.0": { scm: { url: "https://github.com/acme/kettle", tag: "release_1.2.0" } },
		},
		repositories: { "acme/kettle": { releases: [toRelease("release_1.2.0"), toRelease("nightly_1.1.0")] } },
	})
	expect(toNotedVersions(releaseEvidence)).toEqual(["1.2.0"])
})

test("a parent of the same release names the source repository and a parent of another release does not", async () => {
	const guavaEvidence = await readEvidence("com.google.guava:guava:33.4.0-jre", {
		repositories: {
			"google/guava": { releases: [toRelease("v33.8.0")], filesByTag: { "v33.8.0": { "pom.xml": guavaParentPom } } },
		},
	})
	expect(guavaEvidence.releaseEvidence).toMatchObject({
		latestStablePackageVersion: "33.8.0-jre",
		packageRepositoryUrl: "https://github.com/google/guava",
		packageMetadataByVersion: { "33.8.0-jre": { engines: { java: 8 } } },
	})
	// the root build file at the bare tag builds several artifacts
	expect(guavaEvidence.releaseEvidence.changes).toEqual([])

	// a company-wide parent has its own source and its own version
	const { releaseEvidence } = await readEvidence("com.acme:kettle:1.0.0", {
		versionLists: { "com.acme:kettle": ["1.0.0", "1.1.0"] },
		stubPoms: {
			"com.acme:kettle:1.1.0": { parent: { groupId: "com.acme", artifactId: "company", version: "7" } },
			"com.acme:company:7": { scm: { url: "https://github.com/acme/company" } },
		},
	})
	expect(releaseEvidence.packageRepositoryUrl).toBeUndefined()
	expect(releaseEvidence.packageCoverageReasons).toEqual(["The package’s POM lists no source repository."])
})

const guavaParentPom = `<project><artifactId>guava-parent</artifactId><modules><module>guava</module></modules></project>`

test("a tag that holds the artifact's name gives the notes of the release", async () => {
	const kettleReleases = {
		versionLists: { "com.acme:kettle": ["1.0.0", "1.1.0", "1.2.0", "1.3.0", "1.4.0"] },
		stubPoms: { "com.acme:kettle:1.4.0": { scm: { connection: "scm:git:git@github.com:acme/kitchen.git" } } },
	}
	const { releaseEvidence } = await readEvidence("com.acme:kettle:1.0.0", {
		...kettleReleases,
		repositories: {
			"acme/kitchen": {
				releases: ["kettle@1.4.0", "kettle/v1.3.0", "kettle-v1.2.0", "kettle-1.1.0", "teapot-1.4.0"].map((tagName) =>
					toRelease(tagName),
				),
			},
		},
	})
	expect(toNotedVersions(releaseEvidence)).toEqual(["1.1.0", "1.2.0", "1.3.0", "1.4.0"])
})

test("a tag shared by many artifacts gives no notes and costs one build file read", async () => {
	const { releaseEvidence, requestedUrls } = await readEvidence(
		"org.springframework.boot:spring-boot-starter-web:3.5.0",
		{
			repositories: {
				"spring-projects/spring-boot": {
					releases: [toRelease("v4.2.1"), toRelease("v3.5.1")],
					filesByTag: {
						"v4.2.1": {
							"settings.gradle": 'rootProject.name="spring-boot-build"\ninclude "starter:spring-boot-starter-web"',
						},
					},
				},
			},
		},
	)
	expect(releaseEvidence.changes).toEqual([])
	expect(releaseEvidence.latestStablePackageVersion).toBe("4.2.1")
	expect(requestedUrls.filter((url) => url.includes("/contents/"))).toHaveLength(3)

	// no older POM is read. the newest one names no tag
	expect(requestedUrls.filter((url) => url.endsWith(".pom"))).toEqual([
		`${CENTRAL}org/springframework/boot/spring-boot-starter-web/4.2.1/spring-boot-starter-web-4.2.1.pom`,
	])
})

test("a bare tag and the root changelog count if the root build file builds this artifact alone", async () => {
	const kettleReleases = {
		versionLists: { "com.acme:kettle": ["1.0.0", "1.1.0.Final", "1.2.0.Final", "1.3.0-M1", "1.3.0.Final"] },
		stubPoms: { "com.acme:kettle:1.3.0.Final": { scm: { url: "http://github.com/acme/kettle/tree/main" } } },
	}
	const settingsFiles = { "settings.gradle.kts": 'rootProject.name = "kettle"' }
	const repositories = {
		"acme/kettle": {
			releases: [toRelease("1.3.0"), toRelease("v1.2.0")],
			filesByTag: {
				"1.3.0": {
					...settingsFiles,
					"CHANGELOG.md": "# Changelog\n\n## 1.1.0\n\n- Add `boil()`\n\n## 1.0.0\n\n- Start",
				},
				"v1.2.0": settingsFiles,
			},
		},
	}
	const { releaseEvidence } = await readEvidence("com.acme:kettle:1.0.0", { ...kettleReleases, repositories })
	expect(releaseEvidence.changes.map(({ version: releaseVersion, url }) => [releaseVersion, url])).toEqual([
		["1.0.0", "https://github.com/acme/kettle/blob/1.3.0/CHANGELOG.md"],
		["1.1.0.Final", "https://github.com/acme/kettle/blob/1.3.0/CHANGELOG.md"],
		["1.2.0.Final", "https://github.com/acme/kettle/releases/tag/v1.2.0"],
		["1.3.0.Final", "https://github.com/acme/kettle/releases/tag/1.3.0"],
	])

	// an included project or a module takes the changelog and the bare tags away
	const sharedBuilds: Record<string, string>[] = [
		{ "settings.gradle.kts": 'rootProject.name = "kettle"\ninclude(":kettle-core")' },
		{ "pom.xml": "<project><artifactId>kettle</artifactId><modules><module >core</module></modules></project>" },
	]
	for (const sharedBuild of sharedBuilds) {
		const sharedEvidence = await readEvidence("com.acme:kettle:1.0.0", {
			...kettleReleases,
			repositories: { "acme/kettle": { ...repositories["acme/kettle"], filesByTag: { "1.3.0": sharedBuild } } },
		})
		expect(sharedEvidence.releaseEvidence.changes).toEqual([])
	}
})

test("a build file that GitHub cannot return leaves one gap and the tags that need no read", async () => {
	const { releaseEvidence } = await readEvidence("com.acme:kettle:1.0.0", {
		versionLists: { "com.acme:kettle": ["1.0.0", "1.1.0", "1.2.0"] },
		stubPoms: {
			"com.acme:kettle:1.1.0": { packaging: "jar" },
			"com.acme:kettle:1.2.0": { scm: { url: "https://github.com/acme/kettle" } },
		},
		repositories: { "acme/kettle": { releases: [toRelease("v1.2.0"), toRelease("kettle-1.1.0")] } },
		toFailureResponse: (url) => (url.includes("/contents/") ? new Response("no", { status: 451 }) : undefined),
	})
	expect(toNotedVersions(releaseEvidence)).toEqual(["1.1.0"])
	expect(releaseEvidence.packageCoverageReasons).toEqual(["Couldn’t read the root build file at every release tag."])
})

test("the newest POM names the artifact that took over and not the installed one", async () => {
	const { releaseEvidence, requestedUrls } = await readEvidence("mysql:mysql-connector-java:8.0.30")
	expect(releaseEvidence.packageMetadataByVersion["8.0.30"]).toEqual({
		deprecated: "Maven Central lists com.mysql:mysql-connector-j as the new name of this package",
		replacementPackageName: "com.mysql:mysql-connector-j",
		replacementPackageVersion: "8.0.33",
	})
	expect(releaseEvidence.publishedAtByPackageVersion["8.0.30"]).toBe("2022-07-01T03:18:51.000Z")

	// the old name has no source to read, and the new name is read only through the same check as every other package
	expect(requestedUrls.some((url) => url.includes("api.github.com") || url.includes("com/mysql"))).toBe(false)
})

test("a release that is newer than the Inspection and a pre-release are no latest version", async () => {
	const { releaseEvidence } = await readEvidence("com.acme:kettle:6.0.0.Final", {
		versionLists: { "com.acme:kettle": ["5.3.39.RELEASE", "6.0.0.Final", "6.1.0-M2", "6.1.0-RC1", "6.1.0", "6.2.0"] },
		stubPoms: {
			"com.acme:kettle:6.2.0": { packaging: "jar", lastModified: "Mon, 21 Dec 2026 00:00:00 GMT" },
			"com.acme:kettle:6.1.0": { packaging: "jar", lastModified: "Mon, 14 Dec 2026 00:00:00 GMT" },
		},
		javaRequirements: { "com.acme:kettle:6.1.0": [21, 17] },
	})
	expect(releaseEvidence.latestStablePackageVersion).toBe("6.1.0")
	expect(releaseEvidence.packageMetadataByVersion["6.1.0"]?.engines).toEqual({ java: 17 })
})

test("a response with no time and a release with no module file leave both facts unknown", async () => {
	const { releaseEvidence, requestedUrls } = await readEvidence("com.acme:kettle:1.0.0", {
		versionLists: { "com.acme:kettle": ["1.0.0", "1.1.0"] },
		stubPoms: { "com.acme:kettle:1.1.0": { packaging: "jar" } },
	})
	expect(releaseEvidence.latestStablePackageVersion).toBe("1.1.0")
	expect(releaseEvidence.publishedAtByPackageVersion).toEqual({})

	// the missing module file is asked for once and is no gap
	expect(requestedUrls.filter((url) => url.endsWith("/kettle-1.1.0.module"))).toHaveLength(1)
	expect(releaseEvidence.packageMetadataByVersion["1.1.0"]).toEqual({})
	expect(releaseEvidence.packageCoverageReasons).toEqual(["The package’s POM lists no source repository."])
})

test("a registry that goes down between two reads keeps what was read and gives one reason", async () => {
	const { releaseEvidence, requestedUrls } = await runWithoutBackoff(() =>
		readEvidence("com.fasterxml.jackson.core:jackson-databind:2.19.0", {
			repositories: {
				"FasterXML/jackson-databind": {
					releases: [toRelease("jackson-databind-2.23.1"), toRelease("jackson-databind-2.19.1")],
				},
			},
			toFailureResponse: (url) => (url.endsWith(".module") ? new Response("no", { status: 503 }) : undefined),
		}),
	)
	expect(toNotedVersions(releaseEvidence)).toEqual(["2.19.1", "2.23.1"])
	expect(releaseEvidence.packageCoverageReasons).toEqual(["Couldn’t read the package metadata from Maven Central."])

	// the last requests are the two that had left when Maven Central went down
	expect(new Set(requestedUrls.filter((url) => url.endsWith(".module"))).size).toBeLessThanOrEqual(2)
})

test("a package with no release in a year asks for the date of its last commit", async () => {
	const { requestedUrls } = await readEvidence("com.acme:kettle:1.0.0", {
		versionLists: { "com.acme:kettle": ["1.0.0", "1.1.0"] },
		stubPoms: {
			"com.acme:kettle:1.1.0": {
				scm: { url: "https://github.com/acme/kettle" },
				lastModified: "Mon, 02 Dec 2024 00:00:00 GMT",
			},
		},
		repositories: { "acme/kettle": {} },
	})
	expect(requestedUrls).toContain("https://api.github.com/repos/acme/kettle/commits?per_page=1")
})

test("a private repository reads the newest release that a public one proved and names the newer one", async () => {
	const kettleReleases = {
		versionLists: { "com.acme:kettle": ["1.0.0", "1.1.0"] },
		stubPoms: {
			"com.acme:kettle:1.1.0": { packaging: "jar", lastModified: "Mon, 14 Dec 2026 00:00:00 GMT" },
			"com.acme:kettle:1.2.0": { packaging: "jar", lastModified: "Tue, 15 Dec 2026 00:00:00 GMT" },
		},
	}
	await readEvidence("com.acme:kettle:1.0.0", kettleReleases)

	// a release that came after the public read has no proof
	const { releaseEvidence, requestedUrls } = await readEvidence(
		"com.acme:kettle:1.0.0",
		{ ...kettleReleases, versionLists: { "com.acme:kettle": ["1.0.0", "1.1.0", "1.2.0"] } },
		false,
	)
	expect(releaseEvidence.latestStablePackageVersion).toBe("1.2.0")
	expect(releaseEvidence.packageCoverageReasons?.[0]).toBe(
		"Carl skipped the Maven Central lookup because he couldn’t confirm this package version was public.",
	)
	expect(requestedUrls.some((url) => url.includes("1.2.0"))).toBe(false)
	expect(requestedUrls).toContain(`${CENTRAL}com/acme/kettle/1.1.0/kettle-1.1.0.pom`)
})

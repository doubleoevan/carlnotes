import { afterEach, expect, spyOn, test } from "bun:test"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { restoreMavenCentral, stubMavenCentral } from "../inspections/mavenCentralTestFixtures"
import { readNpmMetadata } from "../inspections/npmRegistry"
import { readSkillPackage } from "./skillPackageReleases"

afterEach(restoreMavenCentral)

test("the latest version of a Maven package with releases for Java and for Android is the newest release for Java", async () => {
	const groupId = "com.acme"
	const artifactId = "kettle"
	const packageVersions = ["23.0", "33.4.0-android", "33.4.0-jre", "33.5.0-android", "33.5.0-jre"]
	const lastModified = "Thu, 05 Nov 2026 00:00:00 GMT"
	stubMavenCentral({
		versionLists: { "com.acme:kettle": packageVersions },
		// the release for Java and the release for Android have the same tag
		stubPoms: Object.fromEntries(
			packageVersions.map((version) => {
				const scm = { url: "https://github.com/acme/kettle", tag: `v${version.split("-")[0]}` }
				return [`com.acme:kettle:${version}`, { groupId, artifactId, version, scm, lastModified }]
			}),
		),
		repositories: {
			"acme/kettle": {
				releases: [{ tagName: "v33.5.0", publishedAt: "2026-11-05T00:00:00Z", body: "- Remove `Kettle.whistle`" }],
			},
		},
	})
	const skillPackage = await readSkillPackage("maven:com.acme:kettle")
	expect(skillPackage["dist-tags"].latest).toBe("33.5.0-jre")
	expect(skillPackage.releaseNotes?.map(({ version, text }) => [version, text])).toEqual([
		["33.5.0-jre", "- Remove `Kettle.whistle`"],
	])
})

test("both npm readers read a document of more than 50 MB", async () => {
	const npmDocument = {
		name: "kettle",
		"dist-tags": { latest: "2.0.0" },
		time: { "2.0.0": "2026-11-05T00:00:00Z" },
		versions: { "2.0.0": { name: "kettle", version: "2.0.0" } },
	}

	// the spaces before the document are valid JSON
	const longNpmDocumentText = `${" ".repeat(60_000_000)}${JSON.stringify(npmDocument)}`
	const fetchPublicUrlSpy = spyOn(publicFetch, "fetchPublicUrl").mockImplementation(
		async () => new Response(longNpmDocumentText),
	)

	// the readers have separate caches, so each reader reads the whole document
	try {
		expect((await readNpmMetadata("kettle"))["dist-tags"].latest).toBe("2.0.0")
		expect((await readSkillPackage("kettle"))["dist-tags"].latest).toBe("2.0.0")
	} finally {
		fetchPublicUrlSpy.mockRestore()
	}
})

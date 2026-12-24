// check what the crates.io client sends, how a failed read ends, which crate versions are on record as public, and what
// a crate's release evidence holds
import { afterEach, beforeEach, expect, test } from "bun:test"
import * as redisRateLimits from "@carlnotes/db/redisRateLimits"
import { isTransientDependency } from "@carlnotes/server/inspectionRetry"
import { OversizedBodyError } from "@carlnotes/server/publicFetch"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import { PackageRegistryError } from "./packageRegistryFetch"
import { SHOP_REPOSITORY } from "./repositoryReaderTestFixtures"
import { endRustRegistryTest, startRustRegistryTest, stubCratesIo } from "./rustPackageTestFixtures"
import { createRustEvidenceReader, publicCrates } from "./rustRegistry"

beforeEach(startRustRegistryTest)
afterEach(endRustRegistryTest)

const AS_OF = new Date("2026-06-01T00:00:00Z")
const KETTLE_URL = "https://crates.io/api/v1/crates/kettle"

// a sha256 of one repeated letter. each version in the stubbed response has its own letter
const toChecksum = (checksumLetter: string): string => checksumLetter.repeat(64)

// a recorded crates.io response for one crate, cut down to a few of its fields. crates.io lists the newest version first
const KETTLE_METADATA = {
	crate: {
		id: "kettle",
		name: "kettle",
		max_stable_version: "2.0.0",
		repository: null as string | null,
		downloads: 1200,
	},
	versions: [
		{ num: "2.0.0", yanked: false, created_at: "2026-06-10T08:00:00.000000Z", rust_version: "1.90", checksum: "a" },
		{
			num: "1.12.0-rc.1",
			yanked: false,
			created_at: "2026-05-20T08:00:00.000000Z",
			rust_version: "1.85",
			checksum: "b",
		},
		{ num: "1.11.0", yanked: true, created_at: "2026-05-10T08:00:00.000000Z", rust_version: "1.85", checksum: "c" },
		{ num: "1.10.0", yanked: false, created_at: "2026-04-01T08:00:00.000000Z", rust_version: "1.85", checksum: "d" },
		{ num: "1.9.0", yanked: false, created_at: "2026-03-01T08:00:00.000000Z", rust_version: "1.80", checksum: "e" },
		{ num: "1.0.0", yanked: false, created_at: "2025-01-01T08:00:00.000000Z", rust_version: null, checksum: "f" },
	].map((crateVersion) => ({ ...crateVersion, crate: "kettle", checksum: toChecksum(crateVersion.checksum) })),
}

// kettle's metadata under the name of the crate that a request asks about
const toKettleResponse = (crateName = "kettle"): Response =>
	Response.json({ ...KETTLE_METADATA, crate: { ...KETTLE_METADATA.crate, name: crateName } })

test("a crate's evidence leaves out a later release and counts a yanked release as retracted", async () => {
	stubCratesIo(toKettleResponse)
	const readCrateEvidence = createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })
	expect(await readCrateEvidence("kettle", ["1.9.0"])).toEqual({
		// 1.11.0 is yanked, 1.12.0-rc.1 is no stable release and 2.0.0 came after the Inspection
		latestStablePackageVersion: "1.10.0",
		packageMetadataByVersion: {
			"1.12.0-rc.1": { engines: { rust: "1.85" } },
			"1.11.0": { engines: { rust: "1.85" }, deprecated: "Release yanked on crates.io", isRetracted: true },
			"1.10.0": { engines: { rust: "1.85" } },
			"1.9.0": { engines: { rust: "1.80" } },
			"1.0.0": {},
		},
		publishedAtByPackageVersion: {
			"1.12.0-rc.1": "2026-05-20T08:00:00.000000Z",
			"1.11.0": "2026-05-10T08:00:00.000000Z",
			"1.10.0": "2026-04-01T08:00:00.000000Z",
			"1.9.0": "2026-03-01T08:00:00.000000Z",
			"1.0.0": "2025-01-01T08:00:00.000000Z",
		},
		url: "https://crates.io/crates/kettle",
		changes: [],
		archived: false,
	})
})

test("a yanked release names a replacement crate only through a link to that crate's page on crates.io", async () => {
	const readReplacement = async (crateVersion: string, yankMessage: string | null): Promise<string | undefined> => {
		// give one version the yank message
		const crateReleases = KETTLE_METADATA.versions.map((crateRelease) =>
			crateRelease.num === crateVersion ? { ...crateRelease, yank_message: yankMessage } : crateRelease,
		)
		stubCratesIo(() => Response.json({ ...KETTLE_METADATA, versions: crateReleases }))
		const releaseEvidence = await createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })("kettle", [])
		return releaseEvidence.packageMetadataByVersion[crateVersion]?.replacementPackageName
	}
	expect(await readReplacement("1.11.0", "Use https://crates.io/crates/samovar instead.")).toBe("samovar")

	// a name in plain words, a link to another site and no message name no crate
	expect(await readReplacement("1.11.0", "moved to samovar")).toBeUndefined()
	expect(await readReplacement("1.11.0", "see https://example.com/crates/samovar")).toBeUndefined()
	expect(await readReplacement("1.11.0", null)).toBeUndefined()

	// a release that is not yanked names no replacement, whatever its message says
	expect(await readReplacement("1.10.0", "https://crates.io/crates/samovar")).toBeUndefined()
})

test("a release whose version or Rust version Cargo does not accept is left out of the evidence", async () => {
	const crateReleases = [
		...KETTLE_METADATA.versions,
		{ ...KETTLE_METADATA.versions[3], num: "1.10.1`; curl example.com`" },
		{ ...KETTLE_METADATA.versions[3], num: "1.10" },
		{ ...KETTLE_METADATA.versions[3], num: "1.10.2", rust_version: "1.85-`curl example.com`" },
		{ ...KETTLE_METADATA.versions[3], num: "1.10.3", rust_version: ">=1.85" },
	]
	stubCratesIo(() => Response.json({ ...KETTLE_METADATA, versions: crateReleases }))
	const releaseEvidence = await createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })("kettle", [])
	expect(Object.keys(releaseEvidence.packageMetadataByVersion).sort()).toEqual([
		"1.0.0",
		"1.10.0",
		"1.11.0",
		"1.12.0-rc.1",
		"1.9.0",
	])
})

test("a crate with no stable release in time names no latest version", async () => {
	const yankedOrLaterVersions = KETTLE_METADATA.versions.filter(({ num }) =>
		["2.0.0", "1.12.0-rc.1", "1.11.0"].includes(num),
	)
	stubCratesIo(() => Response.json({ ...KETTLE_METADATA, versions: yankedOrLaterVersions }))
	const releaseEvidence = await createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })("kettle", [])
	expect(releaseEvidence.latestStablePackageVersion).toBe("")
	expect(Object.keys(releaseEvidence.packageMetadataByVersion)).toEqual(["1.12.0-rc.1", "1.11.0"])
})

test("a request names the client, sends no credential and follows no redirect", async () => {
	const cratesIoRequests = stubCratesIo(toKettleResponse)
	await createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })("kettle", ["1.9.0"])
	expect(cratesIoRequests).toEqual([
		{ url: KETTLE_URL, headers: { "User-Agent": "CarlNotes (https://carlnotes.com)" }, redirect: "manual" },
	])

	// a redirect holds no metadata, and its address is never asked
	const redirectRequests = stubCratesIo(
		() => new Response(null, { status: 301, headers: { location: "https://example.com/kettle" } }),
	)
	const readCrateEvidence = createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })
	await expect(readCrateEvidence("kettle", [])).rejects.toMatchObject({ status: 301 })
	expect(redirectRequests.map(({ url }) => url)).toEqual([KETTLE_URL])
})

test("an invalid crate name sends nothing", async () => {
	const cratesIoRequests = stubCratesIo(toKettleResponse)
	const readCrateEvidence = createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })
	const invalidNames = [
		"",
		"9lives",
		"_kettle",
		"kettle/../admin",
		"kettle?page=2",
		"kéttle",
		"kettle ",
		"k".repeat(65),
	]
	for (const invalidName of invalidNames) {
		await expect(readCrateEvidence(invalidName, [])).rejects.toThrow("Invalid crate name")
	}

	// the longest name that crates.io accepts is read, and no other name took a turn
	await readCrateEvidence("k".repeat(64), [])
	expect(cratesIoRequests.map(({ url }) => url)).toEqual([`https://crates.io/api/v1/crates/${"k".repeat(64)}`])
	expect(redisRateLimits.takeRateLimitSlot).toHaveBeenCalledTimes(1)
})

test("a crate that crates.io does not list throws its status and is not asked for again", async () => {
	const cratesIoRequests = stubCratesIo(() => Response.json({ errors: [{ detail: "Not Found" }] }, { status: 404 }))
	const readCrateEvidence = createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })
	const thrownError = await readCrateEvidence("kettle", []).catch((error: unknown) => error)
	expect(thrownError).toBeInstanceOf(PackageRegistryError)
	expect((thrownError as PackageRegistryError).status).toBe(404)

	// a 404 is no transient failure, so one request is sent and nothing is recorded
	expect(cratesIoRequests).toHaveLength(1)
	expect(
		publicCrates.hasVersion({ packageName: "kettle", packageVersion: "1.10.0", lockedHash: toChecksum("d") }),
	).toBe(false)
})

test("a crate that crates.io lists under another spelling is not the crate that was asked about", async () => {
	// crates.io returns kettle_core for a request that names kettle-core
	stubCratesIo(() => toKettleResponse("kettle_core"))
	const readCrateEvidence = createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })
	await expect(readCrateEvidence("kettle-core", [])).rejects.toMatchObject({ status: 404 })
	expect(publicCrates.hasName("kettle-core")).toBe(false)

	// the exact name is read and put on record
	await readCrateEvidence("kettle_core", [])
	expect(publicCrates.hasName("kettle_core")).toBe(true)
})

test("a response in another shape and a response past the size limit each fail the read", async () => {
	// a version whose checksum is no text is not the metadata that the reader expects
	const versionsWithoutChecksum = KETTLE_METADATA.versions.map((crateRelease) => ({ ...crateRelease, checksum: null }))
	stubCratesIo(
		() => Response.json({ ...KETTLE_METADATA, versions: versionsWithoutChecksum }),
		() => new Response("not json"),
		() => new Response(JSON.stringify({ ...KETTLE_METADATA, padding: "x".repeat(8_000_000) })),
	)
	const readCrateEvidence = createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })
	await expect(readCrateEvidence("kettle", [])).rejects.toMatchObject({ name: "ZodError" })
	await expect(readCrateEvidence("kettle", [])).rejects.toBeInstanceOf(SyntaxError)
	await expect(readCrateEvidence("kettle", [])).rejects.toBeInstanceOf(OversizedBodyError)

	// a failed read records nothing as public
	expect(
		publicCrates.hasVersion({ packageName: "kettle", packageVersion: "1.10.0", lockedHash: toChecksum("d") }),
	).toBe(false)
})

test("a read recovers after one transient failure", async () => {
	const cratesIoRequests = stubCratesIo(() => new Response("unavailable", { status: 503 }), toKettleResponse)
	const releaseEvidence = await createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })("kettle", [])
	expect(releaseEvidence.latestStablePackageVersion).toBe("1.10.0")
	expect(cratesIoRequests).toHaveLength(2)
})

test("a registry that stays down fails after the shared retries with a transient error", async () => {
	const cratesIoRequests = stubCratesIo(() => new Response("unavailable", { status: 503 }))
	const readCrateEvidence = createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })
	const thrownError = await readCrateEvidence("kettle", []).catch((error: unknown) => error)
	expect(isTransientDependency(thrownError, "registry")).toBe(true)
	expect(thrownError).not.toBeInstanceOf(PackageRegistryError)
	expect(cratesIoRequests).toHaveLength(5)
})

test("a stopped Inspection sends nothing", async () => {
	const cratesIoRequests = stubCratesIo(toKettleResponse)
	const signal = AbortSignal.abort(new Error("stopped"))
	const readCrateEvidence = createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF, signal })
	await expect(readCrateEvidence("kettle", [])).rejects.toThrow("stopped")
	expect(cratesIoRequests).toEqual([])
})

test("cached metadata is used only after crates.io confirms its entity tag", async () => {
	const cratesIoRequests = stubCratesIo(
		() => Response.json(KETTLE_METADATA, { headers: { etag: '"kettle-1"' } }),
		() => new Response(null, { status: 304 }),
	)
	const readCrateEvidence = createRustEvidenceReader({ isPublicRepository: false, asOf: AS_OF })
	const firstEvidence = await readCrateEvidence("kettle", [])
	expect(await readCrateEvidence("kettle", [])).toEqual(firstEvidence)

	// the second request names the entity tag of the first response
	expect(cratesIoRequests.map(({ headers }) => headers)).toEqual([
		{ "User-Agent": "CarlNotes (https://carlnotes.com)" },
		{ "User-Agent": "CarlNotes (https://carlnotes.com)", "If-None-Match": '"kettle-1"' },
	])

	// metadata cached by a private repository's read proves nothing. a public repository's confirmed read records it
	const kettleRelease = { packageName: "kettle", packageVersion: "1.10.0", lockedHash: toChecksum("d") }
	expect(publicCrates.hasVersion(kettleRelease)).toBe(false)
	await createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })("kettle", [])
	expect(publicCrates.hasVersion(kettleRelease)).toBe(true)
})

test("only a public repository's read records a crate's versions as public", async () => {
	stubCratesIo(toKettleResponse)
	const kettleRelease = { packageName: "kettle", packageVersion: "1.10.0", lockedHash: toChecksum("d") }
	await createRustEvidenceReader({ isPublicRepository: false, asOf: AS_OF })("kettle", [])
	expect(publicCrates.hasVersion(kettleRelease)).toBe(false)
	expect(publicCrates.hasName("kettle")).toBe(false)

	// a public repository's read records every version that crates.io returned, the yanked and the later ones too
	await createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })("kettle", [])
	expect(publicCrates.hasVersion(kettleRelease)).toBe(true)
	expect(
		publicCrates.hasVersion({ packageName: "kettle", packageVersion: "1.11.0", lockedHash: toChecksum("c") }),
	).toBe(true)
	expect(publicCrates.hasVersion({ packageName: "kettle", packageVersion: "2.0.0", lockedHash: toChecksum("a") })).toBe(
		true,
	)

	// another name, version or checksum is no match
	expect(publicCrates.hasVersion({ ...kettleRelease, packageName: "teapot" })).toBe(false)
	expect(publicCrates.hasVersion({ ...kettleRelease, packageVersion: "1.10.1" })).toBe(false)
	expect(publicCrates.hasVersion({ ...kettleRelease, lockedHash: toChecksum("e") })).toBe(false)
	expect(publicCrates.hasVersion({ ...kettleRelease, lockedHash: "" })).toBe(false)

	// a replacement crate has only its name to match
	expect(publicCrates.hasName("kettle")).toBe(true)
	expect(publicCrates.hasName("teapot")).toBe(false)
})

test("the public record holds 64 crate names and drops the name that was read longest ago", async () => {
	stubCratesIo(toKettleResponse)
	const readCrateEvidence = createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })
	const isOnRecord = (packageName: string): boolean =>
		publicCrates.hasVersion({ packageName, packageVersion: "1.10.0", lockedHash: toChecksum("d") })

	// fill the record with 64 names
	for (let i = 0; i < 64; i++) {
		await readCrateEvidence(`crate${i}`, [])
	}
	expect(isOnRecord("crate0")).toBe(true)

	// a crate that is read again becomes the newest name, so the next new name drops the second crate
	await readCrateEvidence("crate0", [])
	await readCrateEvidence("crate64", [])
	expect(isOnRecord("crate0")).toBe(true)
	expect(isOnRecord("crate1")).toBe(false)
	expect(isOnRecord("crate2")).toBe(true)
	expect(isOnRecord("crate64")).toBe(true)
})

test("the repository that crates.io names adds the notes of releases after the installed version", async () => {
	stubCratesIo(() =>
		Response.json({
			...KETTLE_METADATA,
			crate: { name: "kettle", repository: "https://github.com/acme/kettle/tree/main/kettle" },
		}),
	)
	// a repository with one tag named for the crate and one bare version tag, and the crate's manifest at each tag
	const tagReads: string[] = []
	const repositoryReader = createGitHubRepositoryReader()
	repositoryReader.readRepository = async () => SHOP_REPOSITORY
	repositoryReader.readReleases = async () => [
		{ tagName: "kettle-v1.10.0", name: null, publishedAt: "2026-04-01T09:00:00Z", body: "- Added `Kettle::boil()`" },
		{ tagName: "v1.9.0", name: null, publishedAt: "2026-03-01T09:00:00Z", body: "- Added `Kettle::pour()`" },
	]
	repositoryReader.readChangelog = async () => undefined
	repositoryReader.readFileAtTag = async (_repository, tagName, path) => {
		// record the read, and name the tag's version in the manifest
		tagReads.push(`${tagName}:${path}`)
		return `[package]\nname = "kettle"\nversion = "${tagName.replace(/^(kettle-)?v/, "")}"\n`
	}

	// the bare tag's manifest is read because 1.9.0 came after the installed 1.0.0
	const readCrateEvidence = createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF, repositoryReader })
	const releaseEvidence = await readCrateEvidence("kettle", ["1.10.0", "1.0.0", "0.1.0"])
	expect(releaseEvidence.packageRepositoryUrl).toBe("https://github.com/acme/kettle")
	expect(releaseEvidence.changes.map(({ version, url }) => [version, url])).toEqual([
		["1.9.0", "https://github.com/acme/kettle/releases/tag/v1.9.0"],
		["1.10.0", "https://github.com/acme/kettle/releases/tag/kettle-v1.10.0"],
	])
	expect(tagReads).toContain("v1.9.0:Cargo.toml")
	expect(releaseEvidence.incomplete).toBeUndefined()

	// with no installed version no bare tag is read
	tagReads.length = 0
	const evidenceWithoutInstalledVersion = await readCrateEvidence("kettle", [])
	expect(evidenceWithoutInstalledVersion.changes.map(({ version }) => version)).toEqual(["1.10.0"])
	expect(tagReads).not.toContain("v1.9.0:Cargo.toml")
})

test("a repository that is not on GitHub leaves a gap and keeps what crates.io returned", async () => {
	stubCratesIo(() =>
		Response.json({ ...KETTLE_METADATA, crate: { name: "kettle", repository: "https://gitlab.com/acme/kettle" } }),
	)
	const releaseEvidence = await createRustEvidenceReader({ isPublicRepository: true, asOf: AS_OF })("kettle", [])
	expect(releaseEvidence.packageCoverageReasons).toEqual(["The listed repository isn’t a supported GitHub URL."])
	expect(releaseEvidence.latestStablePackageVersion).toBe("1.10.0")
})

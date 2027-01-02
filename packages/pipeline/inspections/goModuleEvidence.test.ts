import { afterEach, expect, test } from "bun:test"
import { createGoModuleEvidenceReader, isPublicGoModule } from "./goModuleEvidence"
import { runWithoutBackoff, stubGoModuleProxy } from "./goModuleTestFixtures"

const AS_OF = new Date("2026-12-01")
const ROUTER = "github.com/example/router"
const REPOSITORY_URL = "https://github.com/example/router"

// put the real fetch back after each test. a test stores the restore function of its stub here
let restoreFetch = (): void => {}
afterEach(() => {
	restoreFetch()
	restoreFetch = () => {}
})

test("a module's evidence joins the proxy's releases with the notes of its repository", async () => {
	const goModuleProxyStub = stubGoModuleProxy({
		modules: {
			[ROUTER]: {
				repositoryUrl: REPOSITORY_URL,
				releases: {
					"v1.4.0": { publishedAt: "2026-01-01T00:00:00Z" },
					"v1.5.0": { publishedAt: "2026-03-01T00:00:00Z", goModText: `module ${ROUTER}\ngo 1.25\n` },
					"v1.6.0": { publishedAt: "2026-06-01T00:00:00Z" },
					// published after the Inspection started
					"v1.7.0": { publishedAt: "2026-12-05T00:00:00Z" },
				},
			},
		},
		repositories: {
			"example/router": {
				releases: [
					{ tagName: "v1.6.0", publishedAt: "2026-06-01T00:00:00Z", body: "- Add streaming to Serve" },
					{ tagName: "plugins/cache/v1.6.0", publishedAt: "2026-06-01T00:00:00Z", body: "- Add a cache" },
					{ tagName: "v1.5.0", publishedAt: "2026-03-01T00:00:00Z", body: "- Deprecated Handle" },
				],
			},
		},
	})
	restoreFetch = goModuleProxyStub.restoreFetch
	const source = await createGoModuleEvidenceReader(undefined, AS_OF)(ROUTER, ["v1.4.0"])
	expect(source).toMatchObject({
		latestStablePackageVersion: "v1.6.0",
		url: "https://pkg.go.dev/github.com/example/router",
		packageRepositoryUrl: REPOSITORY_URL,
		archived: false,
	})
	expect(source.changes.map(({ version, url }) => [version, url])).toEqual([
		["v1.5.0", `${REPOSITORY_URL}/releases/tag/v1.5.0`],
		["v1.6.0", `${REPOSITORY_URL}/releases/tag/v1.6.0`],
	])
	expect(source.packageMetadataByVersion["v1.5.0"]?.engines).toEqual({ go: "1.25" })
	expect(source.publishedAtByPackageVersion["v1.6.0"]).toBe("2026-06-01T00:00:00Z")

	// a Go module never needs the repository's package.json
	expect(goModuleProxyStub.requestedUrls.some((url) => url.includes("package.json"))).toBe(false)
})

test("a module in a folder reads only the tags that start with its folder", async () => {
	const modulePath = `${ROUTER}/plugins/cache/v2`
	restoreFetch = stubGoModuleProxy({
		modules: {
			[modulePath]: {
				// the proxy stored these releases before the proxy began to record an origin
				releases: {
					"v2.0.0": { publishedAt: "2026-01-01T00:00:00Z" },
					"v2.1.0": { publishedAt: "2026-06-01T00:00:00Z" },
				},
			},
		},
		repositories: {
			"example/router": {
				releases: [
					{ tagName: "v2.1.0", publishedAt: "2026-06-01T00:00:00Z", body: "Another module" },
					{ tagName: "plugins/cache/v2.1.0", publishedAt: "2026-06-01T00:00:00Z", body: "- Add Expire" },
				],
			},
		},
	}).restoreFetch
	const source = await createGoModuleEvidenceReader(undefined, AS_OF)(modulePath, ["v2.0.0"])
	expect(source.changes.map(({ text }) => text)).toEqual(["- Add Expire"])
})

test("a retracted or deprecated release is never the latest one to move to", async () => {
	const goModText = `// Deprecated: use ${ROUTER}/v2.\nmodule ${ROUTER}\ngo 1.22\n`
	restoreFetch = stubGoModuleProxy({
		modules: {
			[ROUTER]: {
				repositoryUrl: REPOSITORY_URL,
				releases: {
					"v1.4.0": { publishedAt: "2026-01-01T00:00:00Z" },
					"v1.5.0": { publishedAt: "2026-03-01T00:00:00Z" },
					"v1.6.0": {
						publishedAt: "2026-06-01T00:00:00Z",
						goModText: `module ${ROUTER}\ngo 1.22\nretract v1.6.0 // breaks Serve\n`,
					},
				},
			},
			"example.com/old": { releases: { "v1.0.0": { publishedAt: "2026-01-01T00:00:00Z", goModText } } },
		},
		repositories: { "example/router": {} },
	}).restoreFetch
	const readEvidence = createGoModuleEvidenceReader(undefined, AS_OF)
	const source = await readEvidence(ROUTER, ["v1.4.0"])
	expect(source.latestStablePackageVersion).toBe("v1.5.0")
	expect(source.packageMetadataByVersion["v1.6.0"]).toMatchObject({ deprecated: "Retracted", isRetracted: true })
	expect(source.packageMetadataByVersion["v1.5.0"]?.deprecated).toBeUndefined()

	// a deprecation covers every release of the module
	const deprecatedSource = await readEvidence("example.com/old", ["v1.0.0"])
	expect(deprecatedSource.packageMetadataByVersion["v1.0.0"]?.deprecated).toBe(`use ${ROUTER}/v2.`)
	expect(deprecatedSource.packageCoverageReasons).toEqual(["The listed repository isn’t a supported GitHub URL."])
})

test("a release from before the first go.mod is never the latest release", async () => {
	const publishedAt = "2026-01-01T00:00:00Z"
	const incompatibleReleases = { "v2.0.0+incompatible": { publishedAt }, "v11.0.0+incompatible": { publishedAt } }
	restoreFetch = stubGoModuleProxy({
		modules: {
			"example.com/client": { releases: { "v0.38.0": { publishedAt }, ...incompatibleReleases } },
			// the proxy writes this go.mod for a release without a go.mod
			"example.com/engine": {
				releases: { "v1.13.1": { publishedAt, goModText: "module example.com/engine\n" }, ...incompatibleReleases },
			},
		},
	}).restoreFetch
	const readEvidence = createGoModuleEvidenceReader(undefined, AS_OF)
	const clientEvidence = await readEvidence("example.com/client", ["v0.38.0"])
	expect(clientEvidence.latestStablePackageVersion).toBe("v0.38.0")
	expect(Object.keys(clientEvidence.packageMetadataByVersion)).toEqual(["v0.38.0"])

	// expect the old versions of a module that never had a go.mod
	const engineEvidence = await readEvidence("example.com/engine", ["v2.0.0+incompatible"])
	expect(engineEvidence.latestStablePackageVersion).toBe("v11.0.0+incompatible")
})

test("the next major is probed once, under its own module path", async () => {
	const goModuleProxyStub = stubGoModuleProxy({
		modules: {
			[`${ROUTER}/v5`]: { repositoryUrl: REPOSITORY_URL, releases: { "v5.2.0": { publishedAt: "2026-01-01" } } },
			[`${ROUTER}/v6`]: { repositoryUrl: REPOSITORY_URL, releases: { "v6.1.0": { publishedAt: "2026-06-01" } } },
			[`${ROUTER}/v7`]: { repositoryUrl: REPOSITORY_URL, releases: { "v7.0.0": { publishedAt: "2026-07-01" } } },
			"gopkg.in/yaml.v2": { releases: { "v2.4.0": { publishedAt: "2026-01-01" } } },
			"gopkg.in/yaml.v3": { releases: { "v3.0.1": { publishedAt: "2026-06-01" } } },
		},
		repositories: { "example/router": {} },
	})
	restoreFetch = goModuleProxyStub.restoreFetch
	const readEvidence = createGoModuleEvidenceReader(undefined, AS_OF)
	expect((await readEvidence(`${ROUTER}/v5`, ["v5.2.0"])).latestStablePackageVersion).toBe("v6.1.0")
	expect((await readEvidence("gopkg.in/yaml.v2", ["v2.4.0"])).latestStablePackageVersion).toBe("v3.0.1")
	expect(goModuleProxyStub.requestedUrls.some((url) => url.includes("/v7/"))).toBe(false)
})

test("an installed commit keeps its own time, and a module with no release has no version to move to", async () => {
	const commitVersion = "v0.0.0-20260201000000-abcdef123456"
	restoreFetch = stubGoModuleProxy({
		modules: {
			[ROUTER]: {
				repositoryUrl: REPOSITORY_URL,
				releases: {
					"v0.1.0": { publishedAt: "2026-01-01T00:00:00Z" },
					[commitVersion]: { publishedAt: "2026-02-01T00:00:00Z" },
				},
			},
			"example.com/untagged": { releases: { [commitVersion]: { publishedAt: "2026-02-01T00:00:00Z" } } },
		},
		repositories: { "example/router": {} },
	}).restoreFetch
	const readEvidence = createGoModuleEvidenceReader(undefined, AS_OF)
	const source = await readEvidence(ROUTER, [commitVersion])
	expect(source.publishedAtByPackageVersion[commitVersion]).toBe("2026-02-01T00:00:00Z")
	expect((await readEvidence("example.com/untagged", [commitVersion])).latestStablePackageVersion).toBe(commitVersion)
})

test("a proxy that fails midway keeps what it returned and records one gap", async () => {
	restoreFetch = stubGoModuleProxy({
		modules: {
			[ROUTER]: {
				repositoryUrl: REPOSITORY_URL,
				releases: {
					"v1.4.0": { publishedAt: "2026-01-01T00:00:00Z" },
					"v1.5.0": { publishedAt: "2026-03-01T00:00:00Z" },
					"v1.6.0": { publishedAt: "2026-06-01T00:00:00Z" },
				},
			},
		},
		repositories: {
			"example/router": { releases: [{ tagName: "v1.5.0", publishedAt: "2026-03-01T00:00:00Z", body: "- Add Serve" }] },
		},
		toFailureStatus: (url) => (url.endsWith("v1.5.0.info") ? 503 : undefined),
	}).restoreFetch
	const readEvidence = createGoModuleEvidenceReader(undefined, AS_OF)
	const source = await runWithoutBackoff(() => readEvidence(ROUTER, ["v1.4.0"]))
	expect(source.latestStablePackageVersion).toBe("v1.6.0")
	expect(source.packageCoverageReasons).toContain("Couldn’t read every release from the Go module proxy.")
})

test("only GitHub's own word or the Go project's path proves a module public", async () => {
	const goModuleProxyStub = stubGoModuleProxy({
		repositories: { "example/router": {}, "example/private": { isPublic: false } },
	})
	restoreFetch = goModuleProxyStub.restoreFetch
	const modulePaths = [
		"github.com/example/router/v5",
		"golang.org/x/sync",
		"github.com/example/private",
		"example.com/internal/billing",
		"golang.org/evil",
	]
	const results = await Promise.all(modulePaths.map((modulePath) => isPublicGoModule(modulePath)))
	expect(results).toEqual([true, true, false, false, false])
	expect(goModuleProxyStub.requestedUrls.every((url) => url.startsWith("https://api.github.com/repos/example/"))).toBe(
		true,
	)
})

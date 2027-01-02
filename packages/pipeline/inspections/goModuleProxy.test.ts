import { afterEach, expect, test } from "bun:test"
import { parseGoModFile, readGoModFile, readGoModuleRelease, readGoModuleVersions } from "./goModuleProxy"
import { runWithoutBackoff, stubGoModuleProxy } from "./goModuleTestFixtures"
import { isUnknownPackageError, PackageRegistryError } from "./packageRegistryFetch"

const MODULE_PATH = "github.com/BurntSushi/toml"
const modules = {
	[MODULE_PATH]: {
		repositoryUrl: "https://github.com/BurntSushi/toml",
		releases: {
			"v1.10.0": { publishedAt: "2026-03-01T00:00:00Z" },
			"v1.2.0": { publishedAt: "2025-03-01T00:00:00Z" },
			"v1.11.0-rc.1": { publishedAt: "2026-04-01T00:00:00Z" },
		},
	},
}

// put the real fetch back after each test. a test stores the restore function of its stub here
let restoreFetch = (): void => {}
afterEach(() => {
	restoreFetch()
	restoreFetch = () => {}
})

test("a module's versions, release and go.mod are read by its escaped path", async () => {
	const goModuleProxyStub = stubGoModuleProxy({ modules })
	restoreFetch = goModuleProxyStub.restoreFetch
	expect(await readGoModuleVersions(MODULE_PATH)).toEqual(["v1.2.0", "v1.10.0", "v1.11.0-rc.1"])
	expect(await readGoModuleRelease(MODULE_PATH, "v1.10.0")).toEqual({
		version: "v1.10.0",
		publishedAt: "2026-03-01T00:00:00Z",
		repositoryUrl: "https://github.com/BurntSushi/toml",
		tagName: "v1.10.0",
		commitSha: undefined,
	})
	expect((await readGoModFile(MODULE_PATH, "v1.10.0")).goVersion).toBe("1.22")
	expect(goModuleProxyStub.requestedUrls).toEqual([
		"https://proxy.golang.org/github.com/!burnt!sushi/toml/@v/list",
		"https://proxy.golang.org/github.com/!burnt!sushi/toml/@v/v1.10.0.info",
		"https://proxy.golang.org/github.com/!burnt!sushi/toml/@v/v1.10.0.mod",
	])
})

test("a read recovers after one failure", async () => {
	const goModuleProxyStub = stubGoModuleProxy({
		modules,
		toFailureStatus: (_, count) => (count === 1 ? 503 : undefined),
	})
	restoreFetch = goModuleProxyStub.restoreFetch
	expect(await runWithoutBackoff(() => readGoModuleVersions(MODULE_PATH))).toHaveLength(3)
	expect(goModuleProxyStub.requestedUrls).toHaveLength(2)
})

test("a proxy that stays down fails after its retries", async () => {
	const goModuleProxyStub = stubGoModuleProxy({ modules, toFailureStatus: () => 503 })
	restoreFetch = goModuleProxyStub.restoreFetch
	const error = await runWithoutBackoff(() => readGoModuleVersions(MODULE_PATH)).catch((thrownError) => thrownError)
	expect(error).toBeInstanceOf(Error)
	expect(isUnknownPackageError(error)).toBe(false)
	expect(goModuleProxyStub.requestedUrls).toHaveLength(5)
})

test("a module the proxy does not know is asked for once", async () => {
	for (const status of [404, 410]) {
		const goModuleProxyStub = stubGoModuleProxy({ toFailureStatus: () => status })
		const error = await readGoModuleVersions("example.com/unknown").catch((thrownError) => thrownError)
		goModuleProxyStub.restoreFetch()

		// the proxy's 404 or 410 ends the read after one request
		expect(error).toBeInstanceOf(PackageRegistryError)
		expect(isUnknownPackageError(error)).toBe(true)
		expect(goModuleProxyStub.requestedUrls).toHaveLength(1)
	}
})

test("a path or a version the proxy cannot hold sends no request", async () => {
	const goModuleProxyStub = stubGoModuleProxy({ modules })
	restoreFetch = goModuleProxyStub.restoreFetch
	for (const modulePath of ["orders/internal", "github.com/../secrets", "github.com/a/b?x=1", "example.com//a", ""]) {
		expect([modulePath, await readGoModuleVersions(modulePath).catch(() => "refused")]).toEqual([modulePath, "refused"])
	}

	// a version cannot leave its module's folder
	expect(await readGoModFile(MODULE_PATH, "v1.0.0/../../x").catch(() => "refused")).toBe("refused")
	expect(goModuleProxyStub.requestedUrls).toEqual([])
})

test("a go.mod names its Go version, its deprecation and the releases its author took back", () => {
	expect(
		parseGoModFile(
			[
				"// Copyright the authors.",
				"//",
				"// Deprecated: use example.com/router/v2,",
				"// which keeps the same handlers.",
				"//",
				"// See the guide.",
				"module example.com/router // the router",
				"",
				"go 1.23.4",
				"retract v1.0.0 // published by mistake, use v1.0.1",
				"retract (",
				"\t// the cache never expired",
				"\t[v1.2.0, v1.3.1]",
				"\tv1.5.0",
				")",
				"require example.com/retract v1.9.9",
			].join("\r\n"),
		),
	).toEqual({
		goVersion: "1.23.4",
		deprecated: "use example.com/router/v2, which keeps the same handlers.",
		retractedRanges: [
			["v1.0.0", "v1.0.0"],
			["v1.2.0", "v1.3.1"],
			["v1.5.0", "v1.5.0"],
		],
	})
	expect(parseGoModFile("module example.com/router // Deprecated: unmaintained\n").deprecated).toBe("unmaintained")
	expect(parseGoModFile("// Deprecated: an old note\n\nmodule example.com/router\n")).toEqual({
		goVersion: undefined,
		deprecated: undefined,
		retractedRanges: [],
	})
})

test("a go.mod of many unclosed blocks, comment lines and retractions parses at once, with its ranges limited", () => {
	// lines that a pattern over the whole text would scan again from the start of each line
	const goModText = [
		`retract${" ".repeat(100_000)}x(`,
		`module ${"/".repeat(100_000)}\u2028x`,
		..."//\n".repeat(40_000).split("\n"),
		"module example.com/router",
		..."retract v1.0.0\n".repeat(40_000).split("\n"),
		..."retract (\n".repeat(40_000).split("\n"),
	].join("\n")
	const startedAtMs = performance.now()
	const { retractedRanges } = parseGoModFile(goModText)
	expect(performance.now() - startedAtMs).toBeLessThan(1_000)
	expect(retractedRanges).toHaveLength(1_000)
})

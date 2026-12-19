import { afterEach, expect, test } from "bun:test"
import type { InspectionPackageChange, PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { runWithoutBackoff, type StubGoModule, stubGoModuleProxy, toGoSum } from "./goModuleTestFixtures"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { findPackageChangeFindings } from "./packageChangeFinder"
import { files as npmFiles, source as npmSource } from "./packageChangeTestFixtures"
import { readTestSource } from "./sourceReadTestFixtures"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

const AS_OF = new Date("2026-12-01")
const ROUTER = "github.com/example/router/v5"
const REPOSITORY_URL = "https://github.com/example/router"

// a Go module that calls the router twice and also requires a module that no file calls
const goFiles = new Map([
	[
		"api/go.mod",
		`module example.com/api\n\ngo 1.24\n\nrequire (\n\t${ROUTER} v5.1.0\n\tgithub.com/example/migrate v1.0.0\n)\n`,
	],
	[
		"api/main.go",
		[
			"package main",
			"",
			`import "${ROUTER}"`,
			"",
			"func main() {",
			"\thandler := router.New()",
			"\trouter.Serve(handler)",
			"}",
			"",
		].join("\n"),
	],
])
const goSum = toGoSum(`${ROUTER} v5.1.0`, "github.com/example/migrate v1.0.0")

const modules: Record<string, StubGoModule> = {
	[ROUTER]: {
		repositoryUrl: REPOSITORY_URL,
		releases: { "v5.1.0": { publishedAt: "2026-01-01" }, "v5.2.0": { publishedAt: "2026-05-01" } },
	},
	"github.com/example/router/v6": {
		repositoryUrl: REPOSITORY_URL,
		releases: { "v6.0.0": { publishedAt: "2026-07-01" } },
	},
	"github.com/example/migrate": {
		repositoryUrl: "https://github.com/example/migrate",
		releases: {
			"v1.0.0": { publishedAt: "2026-01-01" },
			"v1.1.0": {
				publishedAt: "2026-02-01",
				goModText: "module github.com/example/migrate\ngo 1.24\nretract v1.0.0\n",
			},
		},
	},
}
const repositories = {
	"example/router": {
		releases: [{ tagName: "v5.2.0", publishedAt: "2026-05-01T00:00:00Z", body: "- Add streaming to Serve" }],
	},
	"example/migrate": {},
}

// put the real fetch back after each test. a test stores the restore function of its stub here
let restoreFetch = (): void => {}
afterEach(() => {
	restoreFetch()
	restoreFetch = () => {}
})

type ReportOptions = { snapshotFiles?: Map<string, string>; isPrivate?: boolean; metadata?: [string, string][] }

// run the finder over the files and return what the finder saved and reported
async function readReport({ snapshotFiles = goFiles, isPrivate = false, metadata = [] }: ReportOptions = {}): Promise<{
	packageChanges: InspectionPackageChange[]
	packageCoverageGaps: PackageCoverageGap[]
	fixes: Record<string, string>
	findings: VerifiedInspectionFinding[]
}> {
	const savedReport = {
		packageChanges: [] as InspectionPackageChange[],
		packageCoverageGaps: [] as PackageCoverageGap[],
		fixes: {} as Record<string, string>,
	}
	const findingPass = await runWithoutBackoff(() =>
		findPackageChangeFindings({
			inspectionKind: "upgrades",
			snapshotFiles,
			sourceRead: readTestSource(snapshotFiles, "upgrades"),
			modulePaths: null,
			context: { releases: [], pages: [], costDollars: 0 },
			pass: toFreshInspectionFindingPass(10),
			savePass: async () => {},
			// the ranking is a model call. a requested Stop skips the ranking
			stopRequested: async () => true,
			packageChangeRead: {
				isPrivate,
				asOf: AS_OF,
				metadata: new Map([["api/go.sum", goSum], ...metadata]),
				loadPackageEvidence: async () => ({
					...npmSource,
					publishedAtByPackageVersion: { "1.2.0": "2026-05-01" },
				}),
				save: async (packageChangeRows, _, fixGuidanceByPackageChangeActionId, packageCoverageGaps) => {
					savedReport.packageChanges = packageChangeRows
					savedReport.packageCoverageGaps = packageCoverageGaps
					savedReport.fixes = fixGuidanceByPackageChangeActionId
				},
			},
		}),
	)
	return { ...savedReport, findings: findingPass.findings }
}

test("a direct requirement reports its releases, its next major and the Go commands that move to each", async () => {
	restoreFetch = stubGoModuleProxy({ modules, repositories }).restoreFetch
	const { packageChanges, fixes, findings } = await readReport()
	const routerChanges = packageChanges.filter(({ packageName }) => packageName === ROUTER)
	expect(
		routerChanges.map((row) => [
			row.ecosystem,
			row.targetPackageVersion,
			row.packageChangeKinds,
			row.isPackageMigrationPlanRequired,
		]),
	).toEqual([
		["go", "v5.2.0", ["New features"], false],
		["go", "v6.0.0", ["Breaking changes"], true],
	])

	// the feature cites only the call that the feature names. the major cites every use
	const [feature, nextMajor] = routerChanges
	expect(feature?.packageCallSites).toMatchObject([{ filePath: "api/main.go", line: 7, api: "Serve" }])
	expect(nextMajor?.packageCallSites).toHaveLength(2)
	expect(feature?.packageEvidenceUrl).toBe(`${REPOSITORY_URL}/releases/tag/v5.2.0`)
	expect(nextMajor?.packageEvidenceUrl).toBe("https://pkg.go.dev/github.com/example/router/v6")

	// each fix names its commands, its folder and the cited line
	const featureFix = fixes[feature?.packageChangeActionId ?? ""]
	expect(featureFix).toContain(
		`In \`api\`, run \`go get ${ROUTER}@v5.2.0\`, \`go mod tidy\`, \`go build ./...\` and \`go test ./...\`.`,
	)
	expect(featureFix).toContain("api/main.go:7")
	const majorFix = fixes[nextMajor?.packageChangeActionId ?? ""]
	expect(majorFix).toContain(`Change each import of ${ROUTER} to github.com/example/router/v6.`)
	expect(majorFix).toContain("`go get github.com/example/router/v6@v6.0.0`")
	expect(findings.map(({ filePath, focusLine }) => [filePath, focusLine])).toEqual([
		["api/main.go", 7],
		["api/main.go", 6],
		["api/go.mod", 7],
	])
})

test("a retracted release that no file calls cites its line in go.mod", async () => {
	restoreFetch = stubGoModuleProxy({ modules, repositories }).restoreFetch
	const { packageChanges, findings } = await readReport()
	const retractedChange = packageChanges.find(({ packageName }) => packageName === "github.com/example/migrate")
	expect(retractedChange).toMatchObject({
		packageChangeKinds: ["Deprecations"],
		packageChangeSummary: "github.com/example/migrate v1.0.0 is retracted.",
		packageEvidenceUrl: "https://pkg.go.dev/github.com/example/migrate@v1.0.0",
	})
	const finding = findings.find(({ filePath }) => filePath === "api/go.mod")
	expect(finding).toMatchObject({ symbolName: "github.com/example/migrate", focusLine: 7 })
	expect(finding?.fix).toContain("fits the repository’s Go version")
	expect(finding?.fix).toContain("`go mod tidy`")
})

test("one report holds both ecosystems, and a proxy that stays down costs only the Go modules", async () => {
	const snapshotFiles = new Map([...goFiles, ...npmFiles])
	const metadata: [string, string][] = [
		["package-lock.json", JSON.stringify({ packages: { "node_modules/pages": { version: "1.0.0" } } })],
	]
	const goModuleProxyStub = stubGoModuleProxy({ modules, repositories })
	const mixedReport = await readReport({ snapshotFiles, metadata })
	goModuleProxyStub.restoreFetch()
	expect(new Set(mixedReport.packageChanges.map((row) => row.ecosystem ?? "npm"))).toEqual(new Set(["npm", "go"]))

	// every lookup fails after its retries
	const failingStub = stubGoModuleProxy({ toFailureStatus: () => 503 })
	restoreFetch = failingStub.restoreFetch
	const { packageChanges, packageCoverageGaps } = await readReport({ snapshotFiles, metadata })
	expect(packageChanges).toEqual(mixedReport.packageChanges.filter((row) => !row.ecosystem))
	expect(packageChanges.length).toBeGreaterThan(0)
	const packageCoverageReason = "Couldn’t read the package metadata from the Go module proxy."
	expect(packageCoverageGaps).toEqual(
		expect.arrayContaining([
			{ packageName: ROUTER, packageCoverageReason },
			{ packageName: "github.com/example/migrate", packageCoverageReason },
		]),
	)

	// the proxy is asked about the first module alone. a second module would wait out the same outage
	const askedModulePaths = new Set(
		failingStub.requestedUrls
			.filter((requestedUrl) => requestedUrl.startsWith("https://proxy.golang.org/"))
			.map((requestedUrl) => new URL(requestedUrl).pathname.split("/@")[0]),
	)
	expect(askedModulePaths.size).toBe(1)
})

test("a module the proxy does not know leaves a gap that names the status", async () => {
	restoreFetch = stubGoModuleProxy({
		modules: { [ROUTER]: modules[ROUTER] as StubGoModule },
		repositories,
	}).restoreFetch
	const { packageCoverageGaps } = await readReport()
	expect(packageCoverageGaps).toContainEqual({
		packageName: "github.com/example/migrate",
		packageCoverageReason: "The Go module proxy returned HTTP 404 for the module.",
	})
})

test("a private repository sends the proxy only the modules that GitHub reports public", async () => {
	const goModuleProxyStub = stubGoModuleProxy({
		modules,
		repositories: { "example/router": repositories["example/router"] },
	})
	restoreFetch = goModuleProxyStub.restoreFetch
	const { packageChanges, packageCoverageGaps } = await readReport({ isPrivate: true })
	expect(new Set(packageChanges.map(({ packageName }) => packageName))).toEqual(new Set([ROUTER]))
	expect(packageCoverageGaps).toContainEqual({
		packageName: "github.com/example/migrate",
		packageCoverageReason: "Skipped the Go module proxy lookup because the module wasn’t verified as public.",
	})
	expect(
		goModuleProxyStub.requestedUrls.filter((url) => url.includes("proxy.golang.org") && url.includes("migrate")),
	).toEqual([])
})

import { expect, spyOn, test } from "bun:test"
import type { InspectionPackageChange, PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { gradeInspection } from "./compareInspectionFindings"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import { runWithoutBackoff } from "./goModuleTestFixtures"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { unfinishedInspectionSubjects } from "./inspectionReportCoverage"
import { findPackageChangeFindings } from "./packageChangeFinder"
import { files as npmFiles, source as npmSource } from "./packageChangeTestFixtures"
import { createPythonEvidenceReader } from "./pythonRegistry"
import { SHOP_REPOSITORY } from "./repositoryReaderTestFixtures"
import { readTestSource } from "./sourceReadTestFixtures"

const asOf = new Date("2026-12-01")
const index = {
	name: "parcel-reader",
	files: [
		{ filename: "parcel_reader-1.0.0-py3-none-any.whl", "upload-time": "2025-01-01", yanked: false },
		{ filename: "parcel_reader-1.1.0.tar.gz", "upload-time": "2026-03-01", "requires-python": ">=3.10" },
		{ filename: "parcel_reader-1.2.0.tar.gz", "upload-time": "2026-04-01", yanked: "broken" },
		{ filename: "parcel_reader-1.3rc1.tar.gz", "upload-time": "2026-06-01" },
		{ filename: "parcel_reader-1.4.0.zip", "upload-time": "2027-01-03" },
	],
}
test("read exact PyPI release evidence with a retried index and bounded cache", async () => {
	const requested: string[] = []
	const stub = spyOn(publicFetch, "fetchPublicUrl").mockImplementation(async (url, options) => {
		const request = new URL(url)
		requested.push(request.pathname)
		expect(request.origin).toBe("https://pypi.org")
		expect(options?.redirect).toBe("manual")
		// Replay a rate limit, the public index and an unchanged validation.
		if (requested.length === 1) {
			return new Response(null, { status: 429, headers: { "Retry-After": "0" } })
		}
		if (request.pathname.startsWith("/simple/")) {
			// Check content negotiation and conditional reads.
			const headers = new Headers(options?.headers)
			expect(headers.get("Accept")).toContain("simple.v1+json")
			if (headers.has("If-None-Match")) {
				return new Response(null, { status: 304 })
			}
			return Response.json(index, { headers: { ETag: '"v1"' } })
		}
		// Leave project-wide text out of release claims.
		const version = request.pathname.includes("/1.0.0/") ? "1.0.0" : "1.1.0"
		return Response.json({
			info: {
				version,
				name: "Parcel_Reader",
				classifiers: ["Development Status :: 7 - Inactive"],
				project_urls: version === "1.0.0" ? { Successor: "https://pypi.org/project/next-reader/" } : {},
				description: "General description\n## 1.1.0\nAdd conditional requests to fetch\n## 0.9\nOld feature",
			},
		})
	})
	try {
		const read = createPythonEvidenceReader(asOf)
		const evidence = await runWithoutBackoff(() => read("parcel-reader", ["1.0.0"]))
		// use the replacement only for the release that names it
		expect(evidence.latestStablePackageVersion).toBe("1.1.0")
		expect(evidence.packageMetadataByVersion["1.0.0"]?.replacementPackageName).toBe("next-reader")
		expect(evidence.packageMetadataByVersion["1.0.0"]?.deprecated).toBe(
			"The maintainer marked this package as inactive",
		)
		expect(evidence.packageMetadataByVersion["1.1.0"]?.replacementPackageName).toBeUndefined()
		expect(evidence.packageMetadataByVersion["1.2.0"]?.isRetracted).toBe(true)
		expect(evidence.changes).toMatchObject([{ version: "1.1.0", text: "Add conditional requests to fetch" }])
		// Revalidate without a second download and keep one retry.
		expect((await read("parcel-reader", [])).latestStablePackageVersion).toBe("1.1.0")
		expect(requested.filter((path) => path.startsWith("/simple/"))).toHaveLength(3)
	} finally {
		stub.mockRestore()
	}
})
test("reject missing, oversized and cancelled releases without retrying permanent errors", async () => {
	const stub = spyOn(publicFetch, "fetchPublicUrl").mockImplementation(async (url) =>
		String(url).includes("missing") ? new Response(null, { status: 404 }) : new Response("x".repeat(8000001)),
	)
	try {
		const read = createPythonEvidenceReader(asOf)
		await expect(read("missing", [])).rejects.toMatchObject({ status: 404 })
		await expect(read("oversized", [])).rejects.toThrow()
		// Refuse invalid names and cancellation before any request.
		await expect(read("../secret", [])).rejects.toThrow()
		await expect(createPythonEvidenceReader(asOf, AbortSignal.abort())("cancelled", [])).rejects.toThrow()
		expect(stub).toHaveBeenCalledTimes(2)
	} finally {
		stub.mockRestore()
	}
})

async function outageReport(
	mixed: boolean,
	isPrivate: boolean,
): Promise<{
	gaps: PackageCoverageGap[]
	rows: InspectionPackageChange[]
	incomplete: boolean
	ending?: string
	score: number | null
}> {
	const files = new Map([
		["requirements.txt", "parcel-a==1.0.0\nparcel-b==1.0.0"],
		["src/app.py", "import parcel_a\nparcel_a.read()"],
	])
	// Even a plausible public archive in a private repository needs independent publication evidence.
	if (isPrivate) {
		files.set(
			"uv.lock",
			[
				"[[package]]",
				'name = "parcel-a"',
				'version = "1.0.0"',
				'source = { registry = "https://pypi.org/simple" }',
				'sdist = { url = "https://files.pythonhosted.org/packages/12/34/abcdef/parcel_a-1.0.0.tar.gz" }',
			].join("\n"),
		)
	}
	if (mixed) {
		for (const [path, text] of npmFiles) {
			files.set(path, text.replace("^1.0.0", "1.0.0"))
		}
	}
	const saved = { gaps: [] as PackageCoverageGap[], rows: [] as InspectionPackageChange[], incomplete: false }
	// Keep ranking offline by supplying an installed release with a recorded deprecation.
	const pass = await runWithoutBackoff(() =>
		findPackageChangeFindings({
			inspectionKind: "upgrades",
			snapshotFiles: files,
			sourceRead: readTestSource(files, "upgrades"),
			modulePaths: null,
			context: { releases: [], pages: [], costDollars: 0 },
			// Simulate an earlier attempt that could not grade Tech Stack.
			pass: { ...toFreshInspectionFindingPass(10), unfinishedSubjects: ["stackHealth"] },
			savePass: async () => {},
			packageChangeRead: {
				isPrivate,
				metadata: new Map(),
				asOf,
				// Preserve an independent npm action when PyPI exhausts its retries.
				loadPackageEvidence: async () => ({
					...npmSource,
					changes: [],
					latestStablePackageVersion: "2.0.0",
					packageMetadataByVersion: { "1.0.0": { deprecated: "End of support" }, "2.0.0": {} },
					publishedAtByPackageVersion: { "1.0.0": "2025-01-01", "2.0.0": "2026-10-10" },
				}),
				save: async (rows, incomplete, _, gaps) => {
					Object.assign(saved, { rows, incomplete, gaps })
				},
			},
		}),
	)
	// Use the real publication coverage and card calculation on the settled checkpoint.
	const card = gradeInspection({
		inspectionKind: "upgrades",
		isPartial: saved.incomplete,
		gaps: [{ reason: "package" }],
		unfinishedSubjects: unfinishedInspectionSubjects("upgrades", pass),
		findings: [],
		inspectedLineCount: 5,
		fixedCount: 0,
	})
	return { ...saved, ending: pass.ending?.status, score: card.score }
}

test("finish a mixed or Python-only report after a sustained PyPI outage and withhold unverified private names", async () => {
	const stub = spyOn(publicFetch, "fetchPublicUrl").mockImplementation(async () => new Response(null, { status: 503 }))
	try {
		const privateReport = await outageReport(false, true)
		expect(privateReport.incomplete).toBe(true)
		expect(privateReport.score).toBeNull()
		expect(stub).not.toHaveBeenCalled()
		// Stop retrying the failed registry after one exhausted series.
		for (const mixed of [false, true]) {
			stub.mockClear()
			const report = await outageReport(mixed, false)
			expect(stub).toHaveBeenCalledTimes(5)
			// Retain missing evidence for both distributions through grading.
			expect(report.gaps.map((gap) => gap.packageName)).toEqual(expect.arrayContaining(["parcel-a", "parcel-b"]))
			expect(report.incomplete).toBe(true)
			expect(report.ending).toBe("finished")
			if (!mixed) {
				expect(report.score).toBeNull()
			}
			// Keep the independently verified npm change.
			if (mixed) {
				expect(report.score).not.toBeNull()
				// Check that the independent action is still present after recovery.
				expect(report.rows.map((row) => row.packageName)).toContain("pages")
			}
		}
	} finally {
		stub.mockRestore()
	}
}, 15000)

test("read the newest compatible notes even when the latest stable version needs a newer interpreter", async () => {
	const stub = spyOn(publicFetch, "fetchPublicUrl").mockImplementation(async (url) => {
		const path = new URL(url).pathname
		if (path.startsWith("/simple/")) {
			return Response.json({
				...index,
				files: [
					...index.files,
					{ filename: "parcel_reader-2.0.0.tar.gz", "upload-time": "2026-07-01", "requires-python": ">=3.13" },
				],
			})
		}
		// Return release-specific evidence for the compatible version only.
		const version = path.split("/")[3]
		return Response.json({
			info: {
				name: index.name,
				version: version === "json" ? "2.0.0" : version,
				description: version === "1.1.0" ? "## 1.1.0\nAdd conditional requests to fetch" : "",
			},
		})
	})
	try {
		const evidence = await createPythonEvidenceReader(asOf)("parcel-reader", ["1.0.0"], ["3.11"])
		// Check stable and compatible evidence separately.
		expect(evidence.latestStablePackageVersion).toBe("2.0.0")
		expect(evidence.changes).toMatchObject([{ version: "1.1.0" }])
	} finally {
		stub.mockRestore()
	}
})

test("keep the index after one exhausted JSON retry cycle and isolate permanent misses", async () => {
	let unavailable = true
	let metadataRequests = 0
	const stub = spyOn(publicFetch, "fetchPublicUrl").mockImplementation(async (url) => {
		const path = new URL(url).pathname
		// Return a working package index independent of JSON availability.
		if (path.startsWith("/simple/")) {
			const name = path.split("/")[2] ?? ""
			const releaseFiles = (unavailable ? ["1.0.0"] : ["1.0.0", "1.1.0"]).map((releaseVersion) => ({
				filename: `${name}-${releaseVersion}.tar.gz`,
				"upload-time": "2025-01-01",
			}))
			return Response.json({ name, files: releaseFiles })
		}
		// Simulate an outage, then a single missing release page on the next read.
		metadataRequests++
		if (unavailable || path === "/pypi/parcel-reader/1.1.0/json") {
			return new Response(null, { status: unavailable ? 503 : 404 })
		}
		return Response.json({ info: { name: "parcel-reader", version: "1.0.0", description: "## 1.0.0\nFirst release" } })
	})
	try {
		// Share one retry cycle across both distributions.
		const read = createPythonEvidenceReader(asOf)
		for (const name of ["parcel-reader", "parcel-writer"]) {
			const evidence = await runWithoutBackoff(() => read(name, ["1.0.0"]))
			expect(evidence.latestStablePackageVersion).toBe("1.0.0")
			expect(evidence.packageCoverageReasons).toHaveLength(1)
			expect(metadataRequests).toBe(5)
		}
		// Verify a new read can fetch release metadata despite a missing page of the newest release.
		unavailable = false
		const recovered = await createPythonEvidenceReader(asOf)("parcel-reader", ["1.0.0"])
		expect(recovered.changes).toMatchObject([{ version: "1.0.0" }])
		// Expect the coverage reason to name the release with the missing page.
		expect(recovered.packageCoverageReasons).toEqual(["Couldn’t verify PyPI release metadata for 1.1.0."])
		expect(metadataRequests).toBe(7)
	} finally {
		stub.mockRestore()
	}
})

test("read a two-component PyPI release from its published changelog when the release has no body", async () => {
	const reader = createGitHubRepositoryReader()
	reader.readRepository = async () => SHOP_REPOSITORY
	reader.readDefaultBranchCommit = async () => "abcdef"
	reader.readFiles = async () => new Map([["pyproject.toml", '[project]\nname="parcel-reader"']])
	reader.readMaintenanceDate = async () => undefined
	reader.readReleases = async () => []
	reader.readChangelog = async (_repository, revision) => ({
		text: "## 2.1\nSupport batches\n## 2.0.1\nInitial support",
		committedAt: "2026-02-20",
		commitOrTag: revision,
	})
	// Keep both published spellings intact when comparing releases.
	const stub = spyOn(publicFetch, "fetchPublicUrl").mockImplementation(async (url) => {
		const path = new URL(url).pathname
		if (path.startsWith("/simple/")) {
			return Response.json({
				name: index.name,
				files: ["2.0.1", "2.1"].map((version) => ({
					filename: `parcel_reader-${version}.tar.gz`,
					"upload-time": "2026-02-20",
				})),
			})
		}
		return Response.json({
			info: {
				name: index.name,
				version: path.includes("/2.0.1/") ? "2.0.1" : "2.1",
				project_urls: { Sources: "https://github.com/acme/shop" },
			},
		})
	})
	try {
		// Require the published changelog to retain the two-part version exactly.
		const evidence = await createPythonEvidenceReader(asOf, undefined, reader)(index.name, ["2.0.1"])
		expect(evidence.changes.map((change) => change.version)).toEqual(["2.0.1", "2.1"])
		expect(evidence.changes.at(-1)?.text).toContain("Support batches")
	} finally {
		stub.mockRestore()
	}
})

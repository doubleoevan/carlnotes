import { createHash } from "node:crypto"
import { toInspectionReservationCents } from "@carlnotes/contracts/inspections"
import { findInspectionFindings } from "@carlnotes/pipeline/inspections/findInspectionFindings"
import { createMemoryCheckpointStore } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import type { PackageReleaseEvidence } from "@carlnotes/pipeline/inspections/packageReleaseEvidence"

type Fixture = {
	files: Record<string, string>
	sources: Record<
		string,
		Omit<
			PackageReleaseEvidence,
			"latestStablePackageVersion" | "packageMetadataByVersion" | "publishedAtByPackageVersion" | "measurement"
		> & {
			latest: string
			versions: PackageReleaseEvidence["packageMetadataByVersion"]
			dates: Record<string, string>
			alternative?: string
			measurement?: { before: number; after: number; metric: string }
		}
	>
	planted: string[]
	clean: string[]
	expected: Record<string, string[]>
}
const fixtureFindingTypes = new Map([
	["adopt", "adoptPackageFeature"],
	["replace", "replacePackage"],
])
const digest = "fd1548f87b933b69ced690124301fca1caab97bdfedbbc81752b8978bf8c8386"

/** Exercise the real inspection alias against an immutable synthetic repository and frozen upstream evidence. */
export async function runTechStackEval(month = 0): Promise<{
	report: {
		fixtureName: string
		digest: string
		unsupported: number
		found: number
		flagged: number
		extra: number
		unitCount: number
		passedUnitCount: number
		isBarMet: boolean
		rankingDollars: number
		architectureDollars: number
		costDollars: number
	}
	result: Awaited<ReturnType<typeof findInspectionFindings>>
}> {
	// Reject a changed repository or label before making a model call.
	const text = await Bun.file(new URL("./tech-stack.json", import.meta.url)).text()
	if (
		createHash("sha256")
			.update(`${JSON.stringify(JSON.parse(text), null, 2)}\n`)
			.digest("hex") !== digest
	) {
		throw new Error("Tech Stack fixture changed")
	}
	const fixture: Fixture = JSON.parse(text)
	const snapshotFiles = new Map(Object.entries(fixture.files))
	if (month) {
		snapshotFiles.set("src/month.ts", `export const deliveryMonth = ${month}`)
	}
	const checkpointStore = createMemoryCheckpointStore()
	// Keep upstream reads in memory.
	const findInspectionFindingsResult = await findInspectionFindings({
		checkpointStore,
		inspectionKind: "upgrades",
		modulePaths: null,
		readMode: month ? "incremental" : "full",
		reservedCents: toInspectionReservationCents("upgrades"),
		snapshotFiles,
		treeEntries: [...snapshotFiles].map(([path, body]) => ({ path, size: body.length })),
		context: { releases: [], pages: [], costDollars: 0 },
		packageChangeRead: {
			asOf: new Date("2026-12-08T00:00:00Z"),
			isPrivate: false,
			metadata: new Map(),
			loadPackageEvidence: async (name) => {
				const source = fixture.sources[name]
				if (!source) {
					throw new Error("Unexpected fixture lookup")
				}
				// Keep the frozen repository and its digest independent of internal field names.
				const { latest, versions, dates, alternative, measurement, ...evidence } = source
				return {
					...evidence,
					latestStablePackageVersion: latest,
					packageMetadataByVersion: versions,
					publishedAtByPackageVersion: dates,
					replacementPackageName: alternative,
					measurement: measurement && {
						installedPackageMeasurement: measurement.before,
						replacementPackageMeasurement: measurement.after,
						benchmarkMetric: measurement.metric,
					},
				}
			},
			save: async () => {},
		},
	})
	// Score planted, clean and unlabelled findings independently from Performance and Quality.
	const inspectionFindingPaths = new Set(findInspectionFindingsResult.inspectionFindings.map((row) => row.filePath))
	const verifiedPaths = new Set<string>()
	let unsupportedCount = 0
	for (const row of findInspectionFindingsResult.inspectionFindings) {
		// A path alone cannot prove the action, target and citation match the frozen evidence.
		const expected = fixture.expected[row.filePath]
		if (!expected) {
			continue
		}
		const [kind, ...lines] = expected
		const expectedFix = [...lines, "Refresh the lockfile with npm. npm run test.", row.filePath.concat(":2")].join("\n")
		const expectedFindingType = kind && fixtureFindingTypes.get(kind)
		if (expectedFindingType !== row.findingType || row.fix !== expectedFix || verifiedPaths.has(row.filePath)) {
			unsupportedCount++
			continue
		}
		verifiedPaths.add(row.filePath)
	}
	const foundCount = fixture.planted.filter((path) => verifiedPaths.has(path)).length
	const flaggedCount = fixture.clean.filter((path) => inspectionFindingPaths.has(path)).length
	const extraCount = findInspectionFindingsResult.inspectionFindings.filter(
		(row) => !fixture.planted.includes(row.filePath) && !fixture.clean.includes(row.filePath),
	).length
	const rankingDollars = (await checkpointStore.read())?.pass.spentDollars ?? 0
	const report = {
		fixtureName: "tech-stack",
		digest,
		unsupported: unsupportedCount,
		found: foundCount,
		flagged: flaggedCount,
		extra: extraCount,
		unitCount: 20,
		passedUnitCount: foundCount + 10 - flaggedCount,
		isBarMet: foundCount >= 9 && !unsupportedCount && !flaggedCount && extraCount <= 2,
		rankingDollars,
		architectureDollars: findInspectionFindingsResult.architectureDollars,
		costDollars: rankingDollars + findInspectionFindingsResult.architectureDollars,
	}
	console.log(JSON.stringify(report))
	return { report, result: findInspectionFindingsResult }
}

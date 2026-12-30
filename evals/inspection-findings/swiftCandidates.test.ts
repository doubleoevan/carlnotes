import { expect, test } from "bun:test"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { groupPackageChanges } from "@carlnotes/pipeline/inspections/groupPackageChanges"
import type { PackageChangeRead } from "@carlnotes/pipeline/inspections/packageChangeFinder"
import { listReportedChanges } from "@carlnotes/pipeline/inspections/packageChangeList"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { loadRegistryPackageChanges } from "@carlnotes/pipeline/inspections/registryPackageChanges"
import { readSwiftDependencies } from "@carlnotes/pipeline/inspections/swiftDependencies"
import { createSwiftRegistry } from "@carlnotes/pipeline/inspections/swiftRegistry"
import { verifyPackageChanges } from "@carlnotes/pipeline/inspections/verifyPackageChanges"
import { loadNamedFixture } from "./inspectionFixtures"
import { SWIFT_SUITES } from "./releasePlans"
import { checkHarborFixture } from "./swiftCandidates"
import { readStackFixture } from "./techStackFixtures"

test("freeze the Swift releases, controls and the no-import caller in both maps", async () => {
	const harbor = await loadNamedFixture("harbor-orders")
	await checkHarborFixture(harbor)
	const stack = await readStackFixture("tech-stack-swift")
	expect(Object.keys(stack.expected).sort()).toEqual([...stack.planted].sort())
	expect(SWIFT_SUITES.map((row) => row[1])).toEqual(["full", "full", "incremental"])
}, 20000)

test("deliver exact cited Fix Prompts from frozen Swift release evidence without a model", async () => {
	const fixture = await readStackFixture("tech-stack-swift")
	const snapshotFiles = new Map(Object.entries(fixture.files))
	const source = await readSnapshotSource({ snapshotFiles, inspectionKind: "upgrades" })
	const gaps: PackageCoverageGap[] = []
	const dependencies = readSwiftDependencies(
		new Map([...snapshotFiles, ...Object.entries(fixture.metadata ?? {})]),
		source,
		gaps,
	)
	const packageChangeRead: PackageChangeRead = {
		isPrivate: false,
		metadata: new Map(),
		save: async () => {},
		asOf: new Date("2026-12-08T00:00:00Z"),
		loadSwiftEvidence: async (name) => {
			const { latest, versions, dates, measurement, ...evidence } = fixture.sources[name]!
			return {
				...evidence,
				measurement: measurement && {
					installedPackageMeasurement: measurement.before,
					replacementPackageMeasurement: measurement.after,
					benchmarkMetric: measurement.metric,
				},
				latestStablePackageVersion: latest,
				packageMetadataByVersion: versions,
				publishedAtByPackageVersion: dates,
			}
		},
	}
	// Verify the original location, including calls on a line without their enclosing function's name.
	const { packageChanges } = await loadRegistryPackageChanges({
		packageRegistry: createSwiftRegistry(packageChangeRead),
		dependencies,
		packageCoverageGaps: gaps,
		packageChangeRead,
	})
	const { inspectionFindings } = verifyPackageChanges({
		snapshotFiles,
		dependencies,
		packageManifests: source.packageManifests,
		orderedPackageChanges: listReportedChanges(
			groupPackageChanges({ packageChanges, dependencies, snapshotFiles }),
			gaps,
		),
		mapFilesByPath: new Map(source.map.files.map((file) => [file.path, file])),
	})
	expect(gaps).toEqual([])
	expect(inspectionFindings).toHaveLength(3)
	for (const finding of inspectionFindings) {
		expect(finding.fix).toBe(fixture.expected[finding.filePath]?.slice(1).join("\n") ?? "")
	}
})

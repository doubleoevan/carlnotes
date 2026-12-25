// check how one registry's packages are compared for the many projects of a large solution
import { expect, test } from "bun:test"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import type { PackageChangeRead } from "./packageChangeFinder"
import { dependency } from "./packageChangeTestFixtures"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { loadRegistryPackageChanges } from "./registryPackageChanges"

const PROJECT_COUNT = 300

test("projects on one version share its gaps, and the worker's other jobs run between two projects", async () => {
	// 300 projects use a package at three versions. none of its four releases has notes
	const packageVersions = ["1.0.0", "1.0.1", "1.0.2", "1.1.0"]
	const releaseEvidence: PackageReleaseEvidence = {
		ecosystem: "nuget",
		latestStablePackageVersion: "1.1.0",
		packageMetadataByVersion: Object.fromEntries(packageVersions.map((version) => [version, {}])),
		publishedAtByPackageVersion: Object.fromEntries(packageVersions.map((version) => [version, "2026-01-01"])),
		url: "https://www.nuget.org/packages/Acme.Kettle",
		changes: [],
		archived: false,
	}
	const projectPackages = Array.from({ length: PROJECT_COUNT }, (_, projectIndex) => ({
		...dependency,
		ecosystem: "nuget" as const,
		packageName: "Acme.Kettle",
		installedPackageVersion: `1.0.${projectIndex % 3}`,
		workspace: `src/App${projectIndex}`,
	}))

	// count the turns that another job gets until the changes are loaded
	let turnCount = 0
	let isLoaded = false

	// ask for the next turn in each one
	const countTurns = (): void => {
		turnCount += 1
		if (!isLoaded) {
			setImmediate(countTurns)
		}
	}
	setImmediate(countTurns)

	// load the changes with one read of the package
	let readCount = 0
	const packageCoverageGaps: PackageCoverageGap[] = []
	const { hasEvidence } = await loadRegistryPackageChanges({
		packageRegistry: {
			ecosystem: "nuget",
			versionLabel: "package version",
			replacementLabel: "replacement package",
			isPublicVersion: () => true,
			isPublicName: () => true,
			readEvidence: async () => {
				readCount += 1
				return releaseEvidence
			},
		},
		dependencies: projectPackages,
		packageChangeRead: { isPrivate: false } as PackageChangeRead,
		packageCoverageGaps,
	})
	isLoaded = true
	expect({ hasEvidence, readCount }).toEqual({ hasEvidence: true, readCount: 1 })
	expect(turnCount).toBeGreaterThanOrEqual(PROJECT_COUNT)
	expect(packageCoverageGaps.map(({ packageCoverageReason }) => packageCoverageReason)).toEqual([
		"Missing release notes or dates for 1.0.1, 1.0.2, 1.1.0.",
		"Missing release notes or dates for 1.0.2, 1.1.0.",
		"Missing release notes or dates for 1.1.0.",
	])
})

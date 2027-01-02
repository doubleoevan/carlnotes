import { expect, test } from "bun:test"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { isIsolatedInspectionDatabase } from "./inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests, withInspectionFixture } from "./inspectionRecoveryTestFixtures"
import { dependency, source } from "./packageChangeTestFixtures"
import { loadRegistryPackageChanges } from "./registryPackageChanges"

setUpInspectionRecoveryTests()

test.skipIf(!isIsolatedInspectionDatabase)(
	"resume a registry after a partial batch without repeating packages or gaps",
	async () => {
		await withInspectionFixture("upgrades", async ({ charge: { inspectionId }, topicId, commitSha }) => {
			// Compare a fresh pass with an abort after one full batch and three more packages.
			const names = Array.from({ length: 26 }, (_, index) => `crate-${index}`)
			const controller = new AbortController()
			const reads: string[] = []
			async function lookup(save: boolean, signal?: AbortSignal) {
				const packageCoverageGaps: PackageCoverageGap[] = []
				const dependencies = names.map((packageName) => ({ ...dependency, ecosystem: "cargo" as const, packageName }))
				// Supply a retired version and a release without notes for every package.
				const changes = await loadRegistryPackageChanges({
					dependencies,
					packageCoverageGaps,
					signal,
					packageRegistry: {
						ecosystem: "cargo",
						versionLabel: "crate",
						replacementLabel: "crate",
						isPublicName: () => true,
						isPublicVersion: () => true,
						readEvidence: async (name) => {
							reads.push(name)
							if (signal && reads.length === 13) {
								controller.abort()
							}
							// Give each workspace one change and a gap.
							return {
								...source,
								changes: [],
								packageMetadataByVersion: { ...source.packageMetadataByVersion, "1.0.0": { deprecated: "Retired" } },
							}
						},
					},
					// Scope only the resumable pass to this Inspection.
					packageChangeRead: {
						isPrivate: false,
						metadata: new Map(),
						save: async () => {},
						registryCheckpoint: save ? { inspectionId, topicId, commitSha } : undefined,
					},
				})
				return { ...changes, packageCoverageGaps }
			}
			// Check both resume and an additional replay of the complete read.
			const expected = await lookup(false)
			reads.length = 0
			const interruption = await lookup(true, controller.signal).catch((error: unknown) => error)
			expect(interruption).toMatchObject({ name: "AbortError" })
			expect(await lookup(true)).toEqual(expected)
			expect(await lookup(true)).toEqual(expected)
			expect(reads).toEqual(names)
		})
	},
)

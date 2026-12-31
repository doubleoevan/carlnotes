// the Skill review of a small private repository, which calls one package with one published Skill entry

import { type InspectionFindingPassCheckpoint, toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { joinSourceReads } from "./inspectionSourceRead"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { findThenReview } from "./reviewInspectionSkills"

/**
 * Finishes an independent pass without a finding, reviews the one Skill entry over the caller's stubbed model and
 * returns the pass. The caller's files join the repository.
 */
export async function reviewFixtureSkill(
	callerFiles: Map<string, string> = new Map(),
): Promise<InspectionFindingPassCheckpoint> {
	const files = new Map(callerFiles)
	files.set("src/orders.ts", 'import {read} from "kit"; export const orders = read()')
	files.set("package.json", '{"dependencies":{"kit":"1.2.0"}}')
	files.set(
		"package-lock.json",
		'{"lockfileVersion":3,"packages":{"node_modules/kit":{"version":"1.2.0","resolved":"https://registry.npmjs.org/kit/-/kit-1.2.0.tgz"}}}',
	)
	// Provide one checked release without connecting to the catalog.
	const options: Parameters<typeof findThenReview>[0] = {
		inspectionKind: "performance",
		snapshotFiles: files,
		repository: PRIVATE_REPOSITORY,
		sourceRead: joinSourceReads([], files.keys()),
		treeEntries: [],
		modulePaths: null,
		reservedCents: 10000,
		context: { releases: [], pages: [], costDollars: 0 },
		skillSource: {
			identity: "masking",
			metadata: new Map(),
			load: async () => [
				{
					topicId: "public",
					commit: "a".repeat(40),
					revision: "release",
					createdAt: 1,
					slug: "kit",
					entry: {
						registry: "npm",
						name: "kit",
						id: "read",
						api: "read",
						range: ">=1.0.0 <2.0.0",
						checkedThrough: "1.2.0",
						changedAt: "1.0.0",
						lookFor: "Reads",
						why: "Extra work",
						fix: "Batch reads",
						kinds: ["performance"],
						source: "https://example.org/read",
					},
				},
			],
		},
	}
	// Finish the independent pass before the review asks the model.
	const pass = toFreshInspectionFindingPass(10000)
	await findThenReview(options, { ...options, modelFiles: files, pass, savePass: async () => {} }, async (finder) => {
		pass.ending = { status: "finished", riskPlaces: [] }
		await finder.savePass(pass, 0)
		return pass
	})
	return pass
}

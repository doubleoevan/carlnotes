// the Skill review of a small private repository, which calls one package with one published Skill entry

import type { PublishedInspectionEntry } from "@carlnotes/db/packageSkills"
import { type InspectionFindingPassCheckpoint, toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import type { SkillReviewIdentities } from "./inspectionSkillHistory"
import { joinSourceReads } from "./inspectionSourceRead"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { findThenReview } from "./reviewInspectionSkills"

/** The files of the repository, which uses version 1.2.0 of the package. */
export const FIXTURE_REPOSITORY_FILES: ReadonlyMap<string, string> = new Map([
	["src/orders.ts", 'import {read} from "kit"; export const orders = read()'],
	["package.json", '{"dependencies":{"kit":"1.2.0"}}'],
	[
		"package-lock.json",
		'{"lockfileVersion":3,"packages":{"node_modules/kit":{"version":"1.2.0","resolved":"https://registry.npmjs.org/kit/-/kit-1.2.0.tgz"}}}',
	],
])

/** The one checked release of the package's Skill, so no test connects to the catalog. */
export const FIXTURE_SKILL_ENTRY: PublishedInspectionEntry = {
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
}

type ReviewFixtureSkillOptions = Pick<Parameters<typeof findThenReview>[0], "readMode" | "prior"> & {
	skillReviewIdentities?: SkillReviewIdentities
	// the checkpoint of an earlier attempt, if the review continues from a checkpoint
	findingPass?: InspectionFindingPassCheckpoint
}

/**
 * Finishes an independent pass without a finding, reviews the one Skill entry over the caller's stubbed model and
 * returns the pass. The caller's files join the repository.
 */
export async function reviewFixtureSkill(
	callerFiles: ReadonlyMap<string, string> = new Map(),
	{
		skillReviewIdentities = { identity: "masking" },
		findingPass = toFreshInspectionFindingPass(10000),
		...readOptions
	}: ReviewFixtureSkillOptions = {},
): Promise<InspectionFindingPassCheckpoint> {
	const snapshotFiles = new Map([...callerFiles, ...FIXTURE_REPOSITORY_FILES])
	const options: Parameters<typeof findThenReview>[0] = {
		...readOptions,
		inspectionKind: "performance",
		snapshotFiles,
		repository: PRIVATE_REPOSITORY,
		sourceRead: joinSourceReads([], snapshotFiles.keys()),
		treeEntries: [],
		modulePaths: null,
		reservedCents: 10000,
		context: { releases: [], pages: [], costDollars: 0 },
		skillSource: { ...skillReviewIdentities, metadata: new Map(), load: async () => [FIXTURE_SKILL_ENTRY] },
	}
	// Finish the independent pass before the review asks the model.
	await findThenReview(
		options,
		{ ...options, modelFiles: snapshotFiles, pass: findingPass, savePass: async () => {} },
		async (finder) => {
			findingPass.ending = { status: "finished", riskPlaces: [] }
			await finder.savePass(findingPass, 0)
			return findingPass
		},
	)
	return findingPass
}

// the tests of a finished Skill review. another model, payer or owner reuses the review's answers. an answer that the
// previous release stored is reused too
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as packageSkills from "@carlnotes/db/packageSkills"
import * as proxy from "@carlnotes/models/litellmProxy"
import { estimateSkillReviews } from "./estimateSkillReviews"
import {
	hasReadFile,
	restoreInspectionFindingModel,
	stubInspectionFindingModel,
	toReadFileTurn,
} from "./findInspectionFindingsTestFixtures"
import { type InspectionFindingPassCheckpoint, toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import type { InspectionPriorRead } from "./inspectionReadHistory"
import type { SkillAnswers } from "./inspectionSkillAnswers"
import { loadSkillReviewIdentities, type SkillReviewIdentities } from "./inspectionSkillHistory"
import { FIXTURE_REPOSITORY_FILES, FIXTURE_SKILL_ENTRY, reviewFixtureSkill } from "./inspectionSkillTestFixtures"

// how many requests the reviews of a test sent
let requestCount = 0

beforeEach(() => {
	stubInspectionFindingModel()
	requestCount = 0

	// stub a model that reads one file and then finds the code unaffected
	stubInspectModel(async (modelRequest) => {
		requestCount++
		return hasReadFile(modelRequest)
			? toStubTextTurn('{"answers":["N"],"affected":[]}')
			: toReadFileTurn("package.json")
	})
})

// put the model and the pool back
afterEach(() => {
	restoreInspectionFindingModel()
	restoreConnectionPool()
})

// one Inspection of the Topic, with its billed user, its model and its payer
type TopicInspection = { billedUserId: string; readAlias: string; inspectionPayer: "platform" | "customer" }
const OPUS_INSPECTION: TopicInspection = {
	billedUserId: "owner-1",
	readAlias: "Opus deployment",
	inspectionPayer: "platform",
}
const SKILL_REVIEW_SELECTION = { topicId: "topic-1", githubRepositoryId: 42, selection: "whole repository" }

// return the identities of the Topic's Skill reviews after these Inspections
function loadReviewIdentities(...topicInspections: TopicInspection[]): Promise<SkillReviewIdentities> {
	stubConnectionPool(() =>
		topicInspections.map(({ billedUserId, readAlias, inspectionPayer }) => [billedUserId, readAlias, inspectionPayer]),
	)
	return loadSkillReviewIdentities(SKILL_REVIEW_SELECTION)
}

// the identity that the previous release gave to a review
function toFormerReviewIdentity({ billedUserId, readAlias, inspectionPayer }: TopicInspection): SkillReviewIdentities {
	const { topicId, githubRepositoryId, selection } = SKILL_REVIEW_SELECTION
	return {
		identity: JSON.stringify([billedUserId, topicId, githubRepositoryId, selection, readAlias, inspectionPayer]),
	}
}

// finish a review and return its stored answers
async function reviewSkillOnce(skillReviewIdentities: SkillReviewIdentities): Promise<SkillAnswers> {
	const { skillReview } = await reviewFixtureSkill(new Map(), { skillReviewIdentities })
	const skillAnswers = skillReview?.answers ?? {}
	expect(Object.values(skillAnswers)).toMatchObject([{ outcome: "unaffected" }])
	return skillAnswers
}

// review again in an incremental read that starts from these answers
function reviewSkillAgain(
	skillReviewIdentities: SkillReviewIdentities,
	skillAnswers: SkillAnswers,
): Promise<InspectionFindingPassCheckpoint> {
	return reviewFixtureSkill(new Map(), {
		skillReviewIdentities,
		readMode: "incremental",
		prior: { skillAnswers } as InspectionPriorRead,
	})
}

test("a switch of the model, the payer or the owner repeats no finished review", async () => {
	const skillAnswers = await reviewSkillOnce(await loadReviewIdentities(OPUS_INSPECTION))
	const laterInspections: TopicInspection[] = [
		{ ...OPUS_INSPECTION, readAlias: "Fable deployment" },
		{ ...OPUS_INSPECTION, readAlias: "own key", inspectionPayer: "customer" },
		{ ...OPUS_INSPECTION, billedUserId: "owner-2" },
	]
	for (const laterInspection of laterInspections) {
		// expect the next read to keep the answer and to send no request
		requestCount = 0
		const findingPass = await reviewSkillAgain(
			await loadReviewIdentities(OPUS_INSPECTION, laterInspection),
			skillAnswers,
		)
		expect(requestCount).toBe(0)
		expect(findingPass.usage).toMatchObject({ skillPairs: 1, reusedSkillPairs: 1 })
		expect(findingPass.skillReview?.answers).toEqual(skillAnswers)
		expect(findingPass.ending?.status).toBe("finished")
	}

	// expect a new review for another selection of the same Topic
	const otherSelectionIdentities = await loadSkillReviewIdentities({ ...SKILL_REVIEW_SELECTION, selection: "apps/web" })
	await reviewSkillAgain(otherSelectionIdentities, skillAnswers)
	expect(requestCount).toBeGreaterThan(0)
})

test("a review that the previous release stored is found by its former key and stored under the new key", async () => {
	const formerSkillAnswers = await reviewSkillOnce(toFormerReviewIdentity(OPUS_INSPECTION))
	const fableInspection = { ...OPUS_INSPECTION, readAlias: "Fable deployment" }
	const skillReviewIdentities = await loadReviewIdentities(fableInspection, OPUS_INSPECTION)

	// reuse the stored answer in the first read of this release. the next read finds the answer without a former key
	requestCount = 0
	const { skillReview } = await reviewSkillAgain(skillReviewIdentities, formerSkillAnswers)
	const skillAnswers = skillReview?.answers ?? {}
	expect(Object.keys(skillAnswers)).not.toEqual(Object.keys(formerSkillAnswers))
	expect(Object.values(skillAnswers)).toEqual(Object.values(formerSkillAnswers))
	await reviewSkillAgain({ identity: skillReviewIdentities.identity }, skillAnswers)
	expect(requestCount).toBe(0)

	// expect a new review if no Inspection of this Topic has the former identity
	await reviewSkillAgain(await loadReviewIdentities(fableInspection), formerSkillAnswers)
	expect(requestCount).toBeGreaterThan(0)
})

test("a nested file that takes its parent's package is the only new review of the next read", async () => {
	// start from a finished review of the one file beside the package.json that declares the package
	const skillReviewIdentities = await loadReviewIdentities(OPUS_INSPECTION)
	const earlierSkillAnswers = await reviewSkillOnce(skillReviewIdentities)
	const requestCountPerReview = requestCount

	// add a nested deployment that imports the package too. its own package.json doesn't declare the package
	const nestedFiles = new Map([
		["deployments/aws/package.json", '{"dependencies":{"aws-kit":"1.0.0"}}'],
		["deployments/aws/index.ts", 'import {read} from "kit"; export const invoices = read()'],
	])
	requestCount = 0
	const { usage, skillReview } = await reviewFixtureSkill(nestedFiles, {
		skillReviewIdentities,
		readMode: "incremental",
		prior: { skillAnswers: earlierSkillAnswers } as InspectionPriorRead,
	})

	// expect the finished review to stay, and one new review of the nested file
	expect(usage).toMatchObject({ skillPairs: 2, reusedSkillPairs: 1 })
	expect(requestCount).toBe(requestCountPerReview)
	expect(skillReview?.answers).toMatchObject(earlierSkillAnswers)
})

test("a read that was running during the deploy goes on with the answers of its checkpoint", async () => {
	const formerSkillAnswers = await reviewSkillOnce(toFormerReviewIdentity(OPUS_INSPECTION))
	const findingPass = toFreshInspectionFindingPass(10000)
	findingPass.skillReview = {
		answers: formerSkillAnswers,
		used: { skills: [], unknownVersions: 0 },
		pending: { status: "finished", riskPlaces: [] },
		revisions: { [FIXTURE_SKILL_ENTRY.revision]: FIXTURE_SKILL_ENTRY.commit },
	}

	// expect a full read to continue like an incremental read
	requestCount = 0
	await reviewFixtureSkill(new Map(), {
		skillReviewIdentities: await loadReviewIdentities(OPUS_INSPECTION),
		readMode: "full",
		findingPass,
	})
	expect(requestCount).toBe(0)
	expect(findingPass.ending?.status).toBe("finished")
})

test("the estimate of an incremental read leaves out a review that another model or the previous release finished", async () => {
	spyOn(packageSkills, "loadInspectionEntries").mockImplementation(async function* () {
		yield FIXTURE_SKILL_ENTRY
	})
	spyOn(proxy, "readLiteLLMModelPrices").mockResolvedValue({
		inputCostPerToken: 5e-6,
		outputCostPerToken: 25e-6,
		cacheReadInputTokenCost: 5e-7,
		cacheCreationInputTokenCost: 6.25e-6,
	})
	const reviewedIdentities = [await loadReviewIdentities(OPUS_INSPECTION), toFormerReviewIdentity(OPUS_INSPECTION)]
	for (const reviewedIdentity of reviewedIdentities) {
		const skillAnswers = await reviewSkillOnce(reviewedIdentity)
		const readPlan = {
			billingOwnerId: "owner-1",
			inspectionPayer: "platform" as const,
			prior: { skillAnswers } as InspectionPriorRead,
		}
		const skillReviewIdentities = await loadReviewIdentities(
			{ ...OPUS_INSPECTION, readAlias: "Fable deployment" },
			OPUS_INSPECTION,
		)
		const skillReviewEstimate = await estimateSkillReviews(
			"performance",
			skillReviewIdentities,
			new Map(FIXTURE_REPOSITORY_FILES),
			readPlan,
		)
		expect(skillReviewEstimate?.incremental).toBe(0)
		expect(skillReviewEstimate?.full).toBeGreaterThan(0)
	}
})

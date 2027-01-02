// runs Skill jobs on a real database with a stubbed guide and a stubbed writer: what a stopped, failed, unfunded or
// withdrawn job keeps
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { SkillEvidence } from "@carlnotes/contracts/packageSkills"
import { db } from "@carlnotes/db"
import {
	packageSkills,
	skillCoverageLines,
	skillExtractionCalls,
	skillExtractions,
} from "@carlnotes/db/schema/packageSkills"
import { spends } from "@carlnotes/db/schema/spends"
import { topics } from "@carlnotes/db/schema/topics"
import * as skillEntryWriter from "@carlnotes/models/skillEntryWriter"
import { eq } from "drizzle-orm"
import { isIsolatedInspectionDatabase } from "../inspections/inspectionRecoveryFixtures"
import * as skillEvidenceProcess from "./collectSkillEvidenceProcess"
import { extractSkillEntries } from "./extractSkillEntries"
import { forgetSkillEvidence } from "./loadSkillEvidence"
import * as proposeSkillEntries from "./proposeSkillEntries"
import { scheduleSkillGuide } from "./refreshSkillGuides"
import { SkillReadDeadlineReached } from "./skillGuideAttempts"
import { insertSkillTopic, runWithGuideJob } from "./skillJobTestFixtures"

afterEach(() => {
	mock.restore()
})

// what each stubbed request holds and costs
const REQUEST_HOLD = 0.4
const REQUEST_COST = 0.05

function toGuideSection(sectionText: string): SkillEvidence {
	const url = "https://github.com/acme/lib/blob/main/MIGRATION.md"
	return { name: "lib", url, text: sectionText, version: "2.0.0", versions: ["2.0.0"] }
}

function stubGuideSections(sectionTexts: string[]): void {
	spyOn(skillEvidenceProcess, "collectSkillEvidenceInChildProcess").mockResolvedValue({
		guideSections: sectionTexts.map(toGuideSection),
		evidenceGaps: [],
	})
}

// stub the package's guide with the given sections, and the writer with one that finds no change. return the section
// and the pass of each request that was sent. onRequestSent runs while a request is in flight
function stubGuideAndWriter(
	sectionTexts: string[],
	onRequestSent: (requestCount: number) => void | Promise<void> = () => {},
): string[] {
	const sentRequests: string[] = []
	stubGuideSections(sectionTexts)

	// each request costs the same, whatever it reads
	spyOn(proposeSkillEntries, "prepareSkillProposals").mockImplementation(
		async (guideSection, _repair, focus) =>
			({
				hold: REQUEST_HOLD,
				send: async () => {
					sentRequests.push(`${guideSection.text} in pass ${focus?.pass ?? 1}`)
					await onRequestSent(sentRequests.length)
					return { proposals: [], cost: REQUEST_COST, empty: false, incomplete: false }
				},
			}) as unknown as Awaited<ReturnType<typeof proposeSkillEntries.prepareSkillProposals>>,
	)
	return sentRequests
}

// read a job and its calls as they are stored
async function loadStoredSkillJob(skillExtractionId: string) {
	const [skillJob] = await db.select().from(skillExtractions).where(eq(skillExtractions.id, skillExtractionId))
	const extractionCalls = await db
		.select()
		.from(skillExtractionCalls)
		.where(eq(skillExtractionCalls.extractionId, skillExtractionId))
	return { skillJob, extractionCalls, unsettledCalls: extractionCalls.filter(({ cost }) => cost === null) }
}

const GUIDE_SECTION_TEXTS = ["The first API was removed.", "The second API was removed.", "The third API was removed."]

test.skipIf(!isIsolatedInspectionDatabase)(
	"a job that a deploy stops goes on in the next run, and no section is paid twice",
	async () => {
		await runWithGuideJob(async ({ skillExtractionId, topicId }) => {
			// the worker stops during the second request
			const workerStop = new AbortController()
			const sentRequests = stubGuideAndWriter(GUIDE_SECTION_TEXTS, (requestCount) => {
				if (requestCount === 2) {
					workerStop.abort()
				}
			})
			const { signal } = new AbortController()

			// the request in flight is saved, no other one starts, and the job stays open
			expect(await extractSkillEntries({ skillExtractionId, signal, stopSignal: workerStop.signal })).toBe(true)
			expect(sentRequests).toHaveLength(2)
			const stoppedJob = await loadStoredSkillJob(skillExtractionId)
			expect(stoppedJob.skillJob).toMatchObject({ cursor: 2, doneAt: null })
			expect(stoppedJob.unsettledCalls).toEqual([])

			// the next run reads the rest and closes the job
			expect(await extractSkillEntries({ skillExtractionId, signal })).toBe(false)
			const finishedJob = await loadStoredSkillJob(skillExtractionId)
			expect(finishedJob.skillJob?.doneAt).toBeInstanceOf(Date)
			expect(sentRequests).toEqual(
				[1, 2, 3].flatMap((pass) => GUIDE_SECTION_TEXTS.map((text) => `${text} in pass ${pass}`)),
			)

			// each request has one receipt and one spend
			expect(finishedJob.extractionCalls).toHaveLength(9)
			expect(finishedJob.skillJob?.spent).toBeCloseTo(9 * REQUEST_COST)
			expect(await db.select().from(spends).where(eq(spends.topicId, topicId))).toHaveLength(9)

			// a run after the end sends nothing
			expect(await extractSkillEntries({ skillExtractionId, signal })).toBe(false)
			expect(sentRequests).toHaveLength(9)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a request that was cut off keeps its hold, and its section is read in the next pass",
	async () => {
		await runWithGuideJob(async ({ skillExtractionId }) => {
			// the worker is killed during the second request
			const sentRequests = stubGuideAndWriter(GUIDE_SECTION_TEXTS, (requestCount) => {
				if (requestCount === 2) {
					throw new Error("the worker was killed")
				}
			})
			const { signal } = new AbortController()
			await expect(extractSkillEntries({ skillExtractionId, signal })).rejects.toThrow("the worker was killed")

			// the next run never sends that request again, and reads its section in the second pass
			expect(await extractSkillEntries({ skillExtractionId, signal })).toBe(false)
			expect(new Set(sentRequests).size).toBe(sentRequests.length)
			expect(sentRequests).toContain("The second API was removed. in pass 2")

			// the hold stays on the allowance, and the job names it
			const { skillJob, unsettledCalls } = await loadStoredSkillJob(skillExtractionId)
			expect(unsettledCalls.map(({ hold }) => hold)).toEqual([REQUEST_HOLD])
			expect(skillJob?.gaps).toEqual([expect.stringContaining("Unsettled guide request")])
			expect(skillJob?.doneAt).toBeInstanceOf(Date)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a request that the provider refuses leaves no hold, and the next run sends it again",
	async () => {
		await runWithGuideJob(async ({ skillExtractionId }) => {
			// the second request and the eleventh one are over the provider's rate limit
			const sentRequests = stubGuideAndWriter(GUIDE_SECTION_TEXTS, (requestCount) => {
				if (requestCount === 2 || requestCount === 11) {
					throw new Error("Skill writer HTTP 429")
				}
			})
			const { signal } = new AbortController()
			await expect(extractSkillEntries({ skillExtractionId, signal })).rejects.toThrow("Skill writer HTTP 429")

			// only the settled receipt stays
			const refusedJob = await loadStoredSkillJob(skillExtractionId)
			expect(refusedJob.extractionCalls.map(({ cost }) => cost)).toEqual([REQUEST_COST])

			// the next run reads the refused section in its first pass, and the job pays for nine requests
			expect(await extractSkillEntries({ skillExtractionId, signal })).toBe(false)
			expect(sentRequests.slice(1, 3)).toEqual(Array(2).fill("The second API was removed. in pass 1"))
			const { skillJob, extractionCalls } = await loadStoredSkillJob(skillExtractionId)
			expect(extractionCalls).toHaveLength(9)
			expect(skillJob).toMatchObject({ gaps: [], doneAt: expect.any(Date) })
			expect(skillJob?.spent).toBeCloseTo(9 * REQUEST_COST)

			// the repair of an entry whose check failed is sent again too
			await db.insert(skillCoverageLines).values({
				extractionId: skillExtractionId,
				sourceId: refusedJob.extractionCalls[0]?.id ?? "",
				line: "The first API was removed.",
				state: "repair",
			})
			const checkRepair = { skillExtractionId, signal, isCheckRepair: true }
			await expect(extractSkillEntries(checkRepair)).rejects.toThrow("Skill writer HTTP 429")
			await extractSkillEntries(checkRepair)
			expect(sentRequests).toHaveLength(12)
			expect((await loadStoredSkillJob(skillExtractionId)).unsettledCalls).toEqual([])
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a request that ends after its Topic was deleted still saves what it cost",
	async () => {
		await runWithGuideJob(async ({ skillExtractionId, topicId }) => {
			const sentRequests = stubGuideAndWriter(GUIDE_SECTION_TEXTS, async () => {
				await db.delete(topics).where(eq(topics.id, topicId))
			})
			expect(await extractSkillEntries({ skillExtractionId, signal: new AbortController().signal })).toBe(true)
			expect(sentRequests).toHaveLength(1)

			// the receipt settles together with its spend
			const { skillJob, extractionCalls } = await loadStoredSkillJob(skillExtractionId)
			expect(extractionCalls.map(({ cost }) => cost)).toEqual([REQUEST_COST])
			expect(skillJob).toMatchObject({ topicId: null, spent: REQUEST_COST, doneAt: null })
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a job whose guide could not be read collects its guides once more before it ends",
	async () => {
		await runWithGuideJob(async ({ skillExtractionId }) => {
			// the guide's page fails in the first run
			const sentRequests = stubGuideAndWriter(GUIDE_SECTION_TEXTS)
			const collectSkillEvidenceSpy = spyOn(skillEvidenceProcess, "collectSkillEvidenceInChildProcess")
			collectSkillEvidenceSpy.mockResolvedValueOnce({ guideSections: [], evidenceGaps: ["Missing guide 1"] })
			const { signal } = new AbortController()
			expect(await extractSkillEntries({ skillExtractionId, signal })).toBe(true)
			expect(sentRequests).toEqual([])
			expect((await loadStoredSkillJob(skillExtractionId)).skillJob?.doneAt).toBeNull()

			// the next run reads every section and closes the job, which names no missing guide any more
			expect(await extractSkillEntries({ skillExtractionId, signal })).toBe(false)
			expect(sentRequests).toHaveLength(9)
			expect((await loadStoredSkillJob(skillExtractionId)).skillJob).toMatchObject({
				gaps: ["Guides collected a second time"],
				doneAt: expect.any(Date),
			})
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a job whose guide fails twice ends without it, whatever process runs the job next",
	async () => {
		await runWithGuideJob(async ({ skillExtractionId }) => {
			// no process keeps a collection between the runs
			stubGuideAndWriter(GUIDE_SECTION_TEXTS)
			const collectSkillEvidenceSpy = spyOn(skillEvidenceProcess, "collectSkillEvidenceInChildProcess")
			collectSkillEvidenceSpy.mockResolvedValue({ guideSections: [], evidenceGaps: ["Missing guide 1"] })
			const { signal } = new AbortController()
			expect(await extractSkillEntries({ skillExtractionId, signal })).toBe(true)
			forgetSkillEvidence(skillExtractionId)
			expect(await extractSkillEntries({ skillExtractionId, signal })).toBe(false)

			// the job names the missing guide
			expect(collectSkillEvidenceSpy).toHaveBeenCalledTimes(2)
			expect((await loadStoredSkillJob(skillExtractionId)).skillJob).toMatchObject({
				gaps: ["Guides collected a second time", "Missing guide 1", "No verified public release guide"],
				doneAt: expect.any(Date),
			})
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)("a job ends once its allowance is used up", async () => {
	await runWithGuideJob(async ({ skillExtractionId }) => {
		// the allowance holds one request, and too little is left of it for a second one
		const sentRequests = stubGuideAndWriter(GUIDE_SECTION_TEXTS)
		await db.update(skillExtractions).set({ budget: REQUEST_HOLD }).where(eq(skillExtractions.id, skillExtractionId))
		expect(await extractSkillEntries({ skillExtractionId, signal: new AbortController().signal })).toBe(false)
		expect(sentRequests).toHaveLength(1)

		// the job names the first section that it could not pay for
		const { skillJob } = await loadStoredSkillJob(skillExtractionId)
		expect(skillJob?.gaps).toEqual(["No remaining allowance at section 1"])
		expect(skillJob?.doneAt).toBeInstanceOf(Date)
	})
})

// whether a request asks for a repair, and how many times the same request was sent before
type SentWriterRequest = { isRepair: boolean; earlierAttemptCount: unknown }

// stub the writer with one response for every request, and return the sent requests
function stubWriterResponse(writerResponse: { text: string; truncated: boolean }): SentWriterRequest[] {
	const sentWriterRequests: SentWriterRequest[] = []
	spyOn(skillEntryWriter, "prepareSkillWriter").mockImplementation(async (guideEvidence, changeToRepair) => ({
		hold: REQUEST_HOLD,
		send: async () => {
			sentWriterRequests.push({
				isRepair: Boolean(changeToRepair),
				earlierAttemptCount: guideEvidence.incompleteAttempt ?? 0,
			})
			return { ...writerResponse, cost: REQUEST_COST }
		},
	}))
	return sentWriterRequests
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"a repair whose response has two entries is requested three times and then ends",
	async () => {
		await runWithGuideJob(async ({ skillExtractionId }) => {
			// an earlier request listed one change whose entry needs another wording
			const changeLine = "The first API was removed"
			const extractionCallId = `call:${skillExtractionId}`
			await db.insert(skillExtractionCalls).values({
				id: extractionCallId,
				extractionId: skillExtractionId,
				source: toGuideSection(`${changeLine}.`),
				hold: REQUEST_HOLD,
				cost: REQUEST_COST,
			})
			await db.insert(skillCoverageLines).values({
				extractionId: skillExtractionId,
				sourceId: extractionCallId,
				line: changeLine,
				state: "validation",
				reason: "Describe the failure",
			})

			// every response has the repaired change and a second change
			stubGuideSections([])
			const responseText = JSON.stringify({ changes: [changeLine, "It differs after next"], entries: [null, null] })
			const sentWriterRequests = stubWriterResponse({ text: responseText, truncated: false })
			await extractSkillEntries({ skillExtractionId, signal: new AbortController().signal })

			// the repair is requested three times, and the line has the reason of the refusal
			expect(sentWriterRequests).toEqual(
				[0, 1, 2].map((earlierAttemptCount) => ({ isRepair: true, earlierAttemptCount })),
			)
			const [storedCoverageLine] = await db
				.select()
				.from(skillCoverageLines)
				.where(eq(skillCoverageLines.sourceId, extractionCallId))
			expect(storedCoverageLine).toMatchObject({ state: "refused", reason: "Expected a single repair" })
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a section whose response is always cut off is requested three times in each pass, and the job ends",
	async () => {
		await runWithGuideJob(async ({ skillExtractionId }) => {
			// the section is too short to be read in two halves
			stubGuideSections(["The first API was removed."])
			const sentWriterRequests = stubWriterResponse({ text: '{"changes":["The first API was rem', truncated: true })
			expect(await extractSkillEntries({ skillExtractionId, signal: new AbortController().signal })).toBe(false)

			// each of the three passes sends three requests, and the job lists the unread section as a gap
			const passRequests = [0, 1, 2].map((earlierAttemptCount) => ({ isRepair: false, earlierAttemptCount }))
			expect(sentWriterRequests).toEqual([...passRequests, ...passRequests, ...passRequests])
			const { skillJob } = await loadStoredSkillJob(skillExtractionId)
			expect(skillJob?.doneAt).toBeInstanceOf(Date)
			expect(skillJob?.gaps).not.toEqual([])
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a section of fixes is read once, in the first pass over the guide",
	async () => {
		await runWithGuideJob(async ({ skillExtractionId }) => {
			const fixSectionText = "## v2.0.0\n### Fixes\n#### v2.0.0\n- Fixed the lid."
			const sentRequests = stubGuideAndWriter([
				"The first API was removed.",
				fixSectionText.replace("#### v2.0.0\n", ""),
			])
			expect(await extractSkillEntries({ skillExtractionId, signal: new AbortController().signal })).toBe(false)
			expect(sentRequests).toEqual([
				"The first API was removed. in pass 1",
				`${fixSectionText} in pass 1`,
				"The first API was removed. in pass 2",
				"The first API was removed. in pass 3",
			])
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a run without time for one request fails, so that the job waits",
	async () => {
		await runWithGuideJob(async ({ skillExtractionId }) => {
			const sentRequests = stubGuideAndWriter(GUIDE_SECTION_TEXTS)
			const lateExtraction = extractSkillEntries({
				skillExtractionId,
				signal: new AbortController().signal,
				startRequestsBeforeMs: Date.now(),
			})
			await expect(lateExtraction).rejects.toBeInstanceOf(SkillReadDeadlineReached)
			expect(sentRequests).toEqual([])
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a Skill that is withdrawn during its guide keeps the job open, and its next Topic reads the rest",
	async () => {
		await runWithGuideJob(async ({ skillExtractionId, packageName, ownerId }) => {
			// an admin clears the package while the second request is in flight
			const sentRequests = stubGuideAndWriter(GUIDE_SECTION_TEXTS, async (requestCount) => {
				if (requestCount === 2) {
					// the request goes on once the package is cleared
					await db
						.update(packageSkills)
						.set({ topicId: null, generation: 2 })
						.where(eq(packageSkills.name, packageName))
				}
			})
			const { signal } = new AbortController()

			// the job stays open and the next run of its workflow ends it without a request
			expect(await extractSkillEntries({ skillExtractionId, signal })).toBe(true)
			expect(await extractSkillEntries({ skillExtractionId, signal })).toBe(false)
			expect(sentRequests).toHaveLength(2)
			expect((await loadStoredSkillJob(skillExtractionId)).skillJob?.doneAt).toBeNull()

			// the package goes to another Topic, which takes over the job with its receipts and its allowance
			const nextTopicId = await insertSkillTopic({ ownerId, packageName })
			await db
				.update(packageSkills)
				.set({ topicId: nextTopicId, generation: 3 })
				.where(eq(packageSkills.name, packageName))
			await db.transaction((transaction) => scheduleSkillGuide(transaction, nextTopicId, packageName, 3))

			// its run reads what is left and pays for no section twice
			expect(await extractSkillEntries({ skillExtractionId, signal })).toBe(false)
			const { skillJob } = await loadStoredSkillJob(skillExtractionId)
			expect(skillJob?.doneAt).toBeInstanceOf(Date)
			expect(skillJob?.spent).toBeCloseTo(sentRequests.length * REQUEST_COST)
			expect(new Set(sentRequests).size).toBe(sentRequests.length)
		})
	},
)

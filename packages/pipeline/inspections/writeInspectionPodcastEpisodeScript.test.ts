// an inspection podcast episode outline's stored input: the repository Journal's Takeaways reach the script call, on
// the kind's default model on a platform-paid Inspection and on the customer's model on an own key
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as execution from "@carlnotes/db/inspectionExecution"
import * as modelCallRows from "@carlnotes/db/inspectionModelCalls"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import * as litellm from "@carlnotes/models/litellm"
import * as inspectionProviderProbe from "@carlnotes/server/inspectionProviderProbe"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import * as writePodcastEpisodeScript from "../podcast/writePodcastEpisodeScript"
import * as inspectionFieldNotes from "./inspectionFieldNotes"
import {
	SCRIPT_INPUT,
	sendStubbedScriptCall,
	sentChatRequestBodies,
	toScriptReply,
} from "./inspectionPodcastEpisodeScriptTestFixtures"
import * as inspectionStages from "./inspectionStages"
import * as repositoryJournalReads from "./repositoryJournalReads"
import { outlineInspectionPodcastEpisode } from "./writeInspectionPodcastEpisodeScript"

// the proxy's url and key while a test runs
let restoreEnv = () => {}
beforeEach(() => {
	restoreEnv = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
})

// put back the env, the connection pool, and the module mocks after each test
afterEach(() => {
	restoreEnv()
	restoreConnectionPool()
	mock.restore()
})

// a Takeaway from the repository Journal, as scriptJournalBackground returns it
const JOURNAL_TAKEAWAY_TEXT = "Order lists page by cursor in src/orders.ts"
const JOURNAL_TAKEAWAY_LINE = JSON.stringify({
	tag: "performance",
	text: JOURNAL_TAKEAWAY_TEXT,
	path: "src/orders.ts",
	line: 12,
})

// a podcast episode of one architecture chapter, and the outline that names it
const SCRIPT_CALL_OPTIONS = {
	inspectionId: "inspection-1",
	podcastEpisodeId: "podcast-episode-1",
	billedUserId: "owner-1",
	plan: {
		...SCRIPT_INPUT.plan,
		chapters: [{ chapterKind: "architecture" as const, minutes: 5 }],
		dismissedMentionFindingIds: [],
	},
}
const ONE_CHAPTER_OUTLINE = {
	title: "How the shop is built",
	description: "Carl and Vienna walk through the shop.",
	chapterTitles: ["The order path"],
}

// the outline's stored input: a public Performance Inspection with no saved script, a field note, and a Takeaway
function stubOutlineInput(): void {
	// the podcast episode's row, its pinned Inspection, and an empty checkpoint
	spyOn(writePodcastEpisodeScript, "loadSavedPodcastEpisodeScript").mockResolvedValue(null)
	spyOn(writePodcastEpisodeScript, "addPodcastEpisodeCost").mockResolvedValue(undefined)
	spyOn(inspectionStages, "loadPinnedInspection").mockResolvedValue({
		cost: "0",
		inspectionId: "inspection-1",
		topicId: "topic-1",
		ownerId: "owner-1",
		inspectionKind: "performance",
		commitSha: "abc1234",
		modulePaths: null,
		startedAt: new Date("2026-12-01T00:00:00Z"),
		repository: { githubRepositoryId: 7, githubOwner: "acme", githubName: "shop", visibility: "public" },
	})
	spyOn(inspectionStages, "toPinnedCheckpointStore").mockReturnValue({ read: async () => undefined } as never)

	// the field notes, the repository Journal, the owner's key, and the title's save
	spyOn(inspectionFieldNotes, "loadInspectionFieldNoteTexts").mockResolvedValue(SCRIPT_INPUT.fieldNotes)
	spyOn(repositoryJournalReads, "scriptJournalBackground").mockResolvedValue([JOURNAL_TAKEAWAY_LINE])
	spyOn(litellm, "loadOrProvisionUserLiteLLMKey").mockResolvedValue("sk-user")
	stubConnectionPool()
}

test("a platform-paid outline on GPT-6.2 Astra sends the repository Journal's Takeaways to the kind's default model", async () => {
	// the outline written on an Inspection bound to GPT-6.2 Astra, with its calls recorded and no database row
	stubOutlineInput()
	await sendStubbedScriptCall("code-inspection-model", ONE_CHAPTER_OUTLINE, () =>
		withInspectionCalls(
			"inspection-1",
			"outline",
			() => outlineInspectionPodcastEpisode(SCRIPT_CALL_OPTIONS),
			async () => {},
			{ inspectionKind: "performance", inspectionModel: "openaiPremium" },
		),
	)

	// the call asks for the script alias, and its prompt holds the field note and the Takeaway
	const chatRequestBody = sentChatRequestBodies.at(-1)
	expect(chatRequestBody?.model).toBe("code-inspection-model")
	expect(JSON.stringify(chatRequestBody?.messages)).toContain(JOURNAL_TAKEAWAY_TEXT)
	expect(JSON.stringify(chatRequestBody?.messages)).toContain("Order lists are read in src/orders.ts")
})

test("an own-key OpenAI outline sends the repository Journal's Takeaways to the customer's model", async () => {
	// the stored input, and a Performance Inspection whose grant names GPT-6.2 Astra on the owner's OpenAI key
	stubOutlineInput()
	const openaiGrant = {
		ownerId: "owner-1",
		version: 1,
		credential: { provider: "openai" as const, apiKey: "fixture" },
		modelId: "gpt-6.2-astra",
		efforts: ["high" as const],
		rates: {
			inputCostPerToken: 0.000002,
			outputCostPerToken: 0.00001,
			cacheReadInputTokenCost: 0.0000002,
			cacheCreationInputTokenCost: 0.0000025,
		},
		monthlyLimitCents: 1000,
	}
	spyOn(execution, "loadInspectionExecution").mockResolvedValue({
		grant: openaiGrant,
		inspectionModel: "openaiPremium",
		inspectionKind: "performance",
	})
	spyOn(execution, "inspectionGrant").mockResolvedValue(openaiGrant)
	spyOn(modelCallRows, "saveInspectionAttempt").mockResolvedValue(undefined)

	// the adapter's invocations, each answered with the outline
	const invokedModelIds: string[] = []
	const invocationBodies: string[] = []
	spyOn(inspectionProviderProbe, "invokeInspectionAdapter").mockImplementation(async (invocation) => {
		invokedModelIds.push(`${invocation.credential.provider}/${invocation.modelId}`)
		invocationBodies.push(JSON.stringify(invocation.body))
		return toScriptReply("customer-openai", ONE_CHAPTER_OUTLINE)
	})
	await withInspectionCalls("inspection-1", "outline", () => outlineInspectionPodcastEpisode(SCRIPT_CALL_OPTIONS))

	// the one call went to the customer's model, and its prompt holds the Takeaway
	expect(invokedModelIds).toEqual(["openai/gpt-6.2-astra"])
	expect(invocationBodies[0]).toContain(JOURNAL_TAKEAWAY_TEXT)
})

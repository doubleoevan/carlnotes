// the model requests about a private package feed. each step that calls a model runs on a finding about the feed. its
// requests hold the feed's placeholder, or the words that a script and a chat say, and no part of the real address
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as litellm from "@carlnotes/models/litellm"
import * as models from "@carlnotes/models/models"
import { toFinishStreamPart, toStepsModel, toTextStreamParts } from "../chat/chatModelTestFixtures"
import { streamChatReply } from "../chat/index"
import * as writePodcastEpisodeScript from "../podcast/writePodcastEpisodeScript"
import { sendFileRequests } from "./fileNoteRequestTestFixtures"
import { findInspectionFindings } from "./findInspectionFindings"
import { ARCHITECTURE_TEXT, hasReadFile, toReadFileTurn, toToolTurn } from "./findInspectionFindingsTestFixtures"
import { createMemoryCheckpointStore, toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import * as inspectionCost from "./inspectionCost"
import { prepareInspectionGuidance } from "./inspectionGuidance"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { OUTLINE, sendStubbedScriptCall, sentChatRequestBodies } from "./inspectionPodcastEpisodeScriptTestFixtures"
import { toStoredInspectionFinding } from "./inspectionRecheckTestFixtures"
import { joinSourceReads } from "./inspectionSourceRead"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import {
	FEED_ARCHITECTURE,
	FEED_FINDING,
	FEED_REPORT,
	PRIVATE_FEED,
	PRIVATE_FEED_PATTERN,
	SERVER_PLACEHOLDER_PATTERN,
	stubFeedFindingRows,
	stubPinnedFeedInspection,
} from "./privateFeedTestFixtures"
import { rankInspectionFindings } from "./rankInspectionFindings"
import { rankPackageFeatureAdoptions } from "./rankPackageFeatureAdoptions"
import { readInspectionArchitecture } from "./readInspectionArchitecture"
import { recheckInspectionFindings } from "./recheckInspectionFindings"
import * as repositoryJournalReads from "./repositoryJournalReads"
import { toTestCheckpointStore } from "./repositoryReaderTestFixtures"
import { findThenReview } from "./reviewInspectionSkills"
import { updateInspectionFieldNotes } from "./updateInspectionFieldNotes"
import { writeInspectionFindingTitles } from "./writeInspectionFindingTitles"
import {
	outlineInspectionPodcastEpisode,
	writeInspectionPodcastEpisodeChapter,
} from "./writeInspectionPodcastEpisodeScript"

// put the connection pool and every spy back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the feed as three package files write it, so that two steps can read another selection of the same repository
const { writtenAddress, placeholderAddress, serverNames } = PRIVATE_FEED
const swiftBuildFiles = new Map([
	["Package.swift", 'let dependency = "https://reader:swiftCanary12@github.com/hidden-team/PrivateMailer.git"'],
	["Config.xcconfig", "API_KEY = swiftCanary34"],
	["App.plist", "<key>Token</key><string>swiftCanary56</string>"],
	["App.xcodeproj/project.xcproj", '{"settings":{"API_KEY":"swiftCanary78"}}'],
])
const swiftSecrets = /swiftCanary|hidden-team|PrivateMailer/i
const NUGET_FILES = new Map([
	...swiftBuildFiles,
	[
		"nuget.config",
		`<configuration>\n  <packageSources>\n    <add key="acme" value="${writtenAddress}" />\n  </packageSources>\n</configuration>`,
	],
	[
		"src/orders.ts",
		"export const orders = [] // swiftCanary12 swiftCanary34 swiftCanary56 swiftCanary78 hidden-team/PrivateMailer",
	],
])
const MAVEN_FILES = new Map([
	["pom.xml", `<project><repositories><repository><url>${writtenAddress}</url></repository></repositories></project>`],
])
const BUNDLER_FILES = new Map([["Gemfile", `source "${writtenAddress}"\n\ngem "acme-lid"\n`]])

// stub the model with a function that returns each turn, and return the list that its requests are added to
function stubModelTurns(toModelTurn: (request: Record<string, unknown>) => unknown): string[] {
	const modelRequests: string[] = []
	stubInspectModel(async (modelRequest) => {
		modelRequests.push(JSON.stringify(modelRequest))
		return toModelTurn(modelRequest)
	})
	return modelRequests
}

// read the feed's file, report the finding, and finish. the last request holds the whole conversation
async function sendFinderRequests(): Promise<string[]> {
	const modelRequests = stubModelTurns((modelRequest) => {
		// the architecture comes from a call with no tools
		if (!modelRequest.tools) {
			return toStubTextTurn(ARCHITECTURE_TEXT)
		}
		if (!hasReadFile(modelRequest)) {
			return toReadFileTurn("nuget.config")
		}

		// report the finding once, then finish
		const hasReportedFinding = JSON.stringify(modelRequest.messages).includes(FEED_REPORT.mechanism)
		return hasReportedFinding
			? toStubTextTurn('{"riskPlaces": []}')
			: toToolTurn("reportInspectionFinding", FEED_REPORT)
	})
	const checkpointStore = createMemoryCheckpointStore()
	await findInspectionFindings({
		readerVersion: 1,
		inspectionKind: "performance",
		snapshotFiles: NUGET_FILES,
		repository: PRIVATE_REPOSITORY,
		sourceRead: joinSourceReads([], NUGET_FILES.keys()),
		treeEntries: [...NUGET_FILES.keys()].map((filePath) => ({ path: filePath, size: 10 })),
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 53_000,
		checkpointStore,
	})

	// the pass keeps the names for people beside the finding, and the credential nowhere
	const finderCheckpoint = await checkpointStore.read()
	expect(finderCheckpoint?.pass.findings[0]?.privateServerPlaceholders).toEqual(serverNames)
	expect(JSON.stringify(finderCheckpoint)).not.toMatch(/feedreader|kettle/)
	expect(JSON.stringify(finderCheckpoint)).not.toMatch(swiftSecrets)
	return modelRequests
}

// draw the architecture of a repository that names the feed in two other package files
async function sendArchitectureRequests(): Promise<string[]> {
	const modelRequests = stubModelTurns(() => toStubTextTurn(ARCHITECTURE_TEXT))
	await readInspectionArchitecture({
		inspectionKind: "performance",
		treeEntries: [],
		snapshotFiles: new Map([...MAVEN_FILES, ...BUNDLER_FILES, ...swiftBuildFiles]),
		repository: PRIVATE_REPOSITORY,
		findings: [FEED_FINDING],
		riskPlaces: FEED_ARCHITECTURE.riskPlaces,
		limitCents: 100,
	})

	// expect both files in the request
	expect(modelRequests.at(-1)).toMatch(/acme-lid.*<url>/)
	return modelRequests
}

// write the guidance of a new finding and of a rechecked one from both package files. their own texts name no server
async function sendGuidanceRequests(): Promise<string[]> {
	const fixGuidance = `Pin ${placeholderAddress}.`
	const modelRequests = stubModelTurns(() =>
		toStubTextTurn(JSON.stringify({ confirmed: true, reason: null, contradiction: null, guidance: fixGuidance })),
	)
	const fieldsWithoutPlaceholders = {
		mechanism: "Each restore asks for every package.",
		fix: "Map the packages.",
		fixSketch: null,
	}
	const { privateServerPlaceholders: _serverNames, ...findingWithoutServerNames } = {
		...FEED_FINDING,
		...fieldsWithoutPlaceholders,
	}
	const checkpointStore = await toTestCheckpointStore({
		pass: { ...toFreshInspectionFindingPass(100), findings: [findingWithoutServerNames] },
		rechecks: {
			limitDollars: 10,
			spentDollars: 0,
			results: { "finding-1": { mechanismStatus: "present", isCut: false } },
		},
	})

	// send both confirmations
	await prepareInspectionGuidance({
		reservedCents: 53_000,
		inspectionKind: "performance",
		snapshotFiles: new Map([...NUGET_FILES, ...MAVEN_FILES]),
		repository: PRIVATE_REPOSITORY,
		treeEntries: [],
		storedFindings: [toStoredInspectionFinding("finding-1", { ...FEED_REPORT, ...fieldsWithoutPlaceholders })],
		checkpointStore,
	})

	// both keep the names of the guidance's placeholders, which are the placeholders that the finder gives the feed
	const guidanceCheckpoint = await checkpointStore.read()
	const guidanceFields = { fixGuidance, privateServerPlaceholders: serverNames }
	expect(guidanceCheckpoint?.pass.findings[0]).toMatchObject(guidanceFields)
	expect(guidanceCheckpoint?.rechecks?.results["finding-1"]).toMatchObject(guidanceFields)
	return modelRequests
}

// recheck the finding of an earlier Inspection against its file alone
async function sendRecheckRequests(): Promise<string[]> {
	const modelRequests = stubModelTurns(() =>
		toStubTextTurn(
			JSON.stringify({
				mechanismStatus: "present",
				contradiction: null,
				reason: null,
				severity: "high",
				isOnHotPath: true,
			}),
		),
	)

	// the pass has ended, so the recheck comes next
	const findingPass = { ...toFreshInspectionFindingPass(100), ending: { status: "finished" as const, riskPlaces: [] } }
	const treeEntries = [...NUGET_FILES.keys()].map((filePath) => ({ path: filePath, size: 10 }))
	const checkpointStore = await toTestCheckpointStore({ pass: findingPass })
	await recheckInspectionFindings({
		reservedCents: 53_000,
		inspectionKind: "performance",
		snapshotFiles: NUGET_FILES,
		repository: PRIVATE_REPOSITORY,
		treeEntries,
		storedFindings: [toStoredInspectionFinding("finding-1", { ...FEED_REPORT })],
		checkpointStore,
	})
	return modelRequests
}

// Review a changed test using only the private server placeholders in the stored finding.
async function sendProofRequests(): Promise<string[]> {
	const modelRequests = stubModelTurns(() => toStubTextTurn('{"assertions":null}'))
	const path = "feed.test.ts"
	const snapshotFiles = new Map([...NUGET_FILES, [path, "test('addresses', () => {})"] as const])
	const finding = toStoredInspectionFinding("finding-1", {
		...FEED_REPORT,
		status: "fixed",
		findingType: "missingAuthorization",
		securityProof: {
			promptVersion: 4,
			digest: "previous",
			behavior: {
				expectedBehavior: {
					sentence: "Only editors can change addresses",
					cases: [
						{ inputClass: "Readers", outcome: "refuse", expectedResult: "Addresses stay the same" },
						{ inputClass: "Editors", outcome: "keep", expectedResult: "The change is saved" },
					],
				},
				testForm: "testCases",
				creditedTests: [
					{ path, label: "addresses", labelOffset: 0, digest: "prior", startLine: 1, endLine: 1, caseIndexes: [0, 1] },
				],
			},
		},
	})
	// Exercise the same production entry as ordinary guidance.
	await prepareInspectionGuidance({
		reservedCents: 53000,
		inspectionKind: "security",
		snapshotFiles,
		repository: PRIVATE_REPOSITORY,
		treeEntries: [],
		storedFindings: [finding],
		checkpointStore: await toTestCheckpointStore({ pass: toFreshInspectionFindingPass(100) }),
	})
	return modelRequests
}

// title the finding from its stored row
async function sendTitleRequests(): Promise<string[]> {
	stubFeedFindingRows()
	const modelRequests = stubModelTurns(() => toStubTextTurn('{"titles": []}'))
	await writeInspectionFindingTitles({ topicId: "topic-1", inspectionKind: "performance" })
	return modelRequests
}

// rank the finding from its stored row
async function sendRankRequests(): Promise<string[]> {
	stubFeedFindingRows()
	const modelRequests = stubModelTurns(() => toStubTextTurn('{"rankedIds": []}'))
	await rankInspectionFindings({ topicId: "topic-1", inspectionKind: "performance" })
	return modelRequests
}

// write the field notes from the stored findings, the architecture and an earlier note
async function sendFieldNoteRequests(): Promise<string[]> {
	stubPinnedFeedInspection()
	stubFeedFindingRows()
	spyOn(inspectionCost, "chargeInspection").mockResolvedValue(undefined)
	const modelRequests = stubModelTurns(() =>
		toStubTextTurn(JSON.stringify({ addedFieldNotes: [], outdatedFieldNoteIds: [] })),
	)
	await updateInspectionFieldNotes({ inspectionId: "inspection-1", reservedCents: 2000 })
	return modelRequests
}

// rank a package's new features with a field note about the feed as their context
async function sendFeatureRankRequests(): Promise<string[]> {
	const modelRequests = stubModelTurns(() => toStubTextTurn('{"scores": []}'))
	await rankPackageFeatureAdoptions(
		[
			{
				packageName: "Polly",
				installedPackageVersion: "8.0.0",
				latestStablePackageVersion: "8.7.0",
				packageVersionPublishedAt: "2026-12-01T00:00:00Z",
				declaringWorkspacePaths: ["."],
				packageCallSites: [],
				packageChangeKinds: ["New features"],
				packageChangeReason: "Rate limits",
				packageChangeSummary: "Limit each client",
				packageEvidenceUrl: "https://www.nuget.org/packages/Polly",
				packageChangeImpactScore: 1,
				isPackageMigrationPlanRequired: false,
			},
		],
		{
			inspectionKind: "upgrades",
			snapshotFiles: NUGET_FILES,
			sourceRead: joinSourceReads([], NUGET_FILES.keys()),
			context: { releases: [], pages: [], costDollars: 0 },
			modulePaths: null,
			fieldNotes: [`Packages come from ${placeholderAddress}.`],
			pass: toFreshInspectionFindingPass(100),
			savePass: async () => {},
		},
	)
	return modelRequests
}

// outline a podcast episode about the finding, then write its chapter
async function sendScriptRequests(): Promise<string[]> {
	stubPinnedFeedInspection()
	stubFeedFindingRows()
	spyOn(writePodcastEpisodeScript, "loadSavedPodcastEpisodeScript").mockResolvedValue(null)
	spyOn(writePodcastEpisodeScript, "addPodcastEpisodeCost").mockResolvedValue(undefined)
	spyOn(repositoryJournalReads, "scriptJournalBackground").mockResolvedValue([`{"text":"${placeholderAddress}"}`])
	spyOn(litellm, "loadOrProvisionUserLiteLLMKey").mockResolvedValue("sk-user")
	const scriptCallOptions = {
		inspectionId: "inspection-1",
		podcastEpisodeId: "podcast-episode-1",
		billedUserId: "owner-1",
		plan: {
			chapters: [{ chapterKind: "finding" as const, minutes: 5, inspectionFindingId: "finding-1" }],
			counts: { newCount: 1, fixedCount: 0, stillOpenCount: 0, reopenedCount: 0 },
			leftOutModulePaths: [],
			riskPlaces: FEED_ARCHITECTURE.riskPlaces,
			dismissedMentionFindingIds: [],
			leftOutFindingCount: 0,
		},
	}
	const scriptOutline = { ...OUTLINE, chapterTitles: ["One feed for every package"] }
	const spokenTurn = { speaker: "host", text: "Every restore asks it.", componentNames: [], style: null }
	const chapterDraft = {
		coldOpen: [{ speaker: "host", text: "Hello.", style: null }],
		parts: [{ turns: [spokenTurn] }, { turns: [spokenTurn] }, { turns: [spokenTurn] }],
		highlight: { componentNames: ["Restore"], edges: [], motion: "none" },
		signOff: [{ speaker: "host", text: "That is all.", style: null }],
		goodbye: [{ speaker: "host", text: "Goodbye.", style: null }],
	}
	sentChatRequestBodies.length = 0
	await sendStubbedScriptCall("code-inspection-model", scriptOutline, () =>
		outlineInspectionPodcastEpisode(scriptCallOptions),
	)
	await sendStubbedScriptCall("code-inspection-model", chapterDraft, () =>
		writeInspectionPodcastEpisodeChapter({ ...scriptCallOptions, outline: scriptOutline, chapterIndex: 0 }),
	)
	return sentChatRequestBodies.map((chatRequestBody) => JSON.stringify(chatRequestBody))
}

// ask about the finding in the Topic's chat or from the podcast player, and return the embedded texts and the prompts
async function sendChatRequests(
	isPodcastChat: boolean,
	chatQuestion = "Where do the packages come from?",
): Promise<{ embeddedTexts: string[]; chatPrompts: string[] }> {
	stubFeedFindingRows((queryText) => {
		if (queryText.startsWith('select "name"')) {
			return [["Shop", "", "weekly", null, null, "invite", [], 10, "performance"]]
		}
		return queryText.includes('inner join "topic_repositories"') ? [["acme", "shop"]] : []
	}, 2)
	const embedPrivateVectorsSpy = spyOn(models, "embedPrivateVectors").mockImplementation(async (sentTexts) =>
		sentTexts.map(() => [1, 0]),
	)
	spyOn(models, "embedVector").mockResolvedValue([1, 0])
	const replyText = isPodcastChat ? '{"speaker":"host","answer":"Pin it."}' : "Pin it."
	const chatModel = toStepsModel([[...toTextStreamParts("1", [replyText]), toFinishStreamPart("stop")]])
	spyOn(models, "chatModel").mockReturnValue(chatModel)

	// read the whole reply
	const chatReply = await streamChatReply({
		topicId: "topic-1",
		question: chatQuestion,
		history: [],
		userId: "owner-1",
		isTopicOwner: true,
		litellmApiKey: "fixture-key",
		podcastEpisodeChapter: isPodcastChat
			? {
					podcastEpisodeId: "podcast-episode-1",
					podcastEpisodeTitle: "The feed",
					chapterPosition: 0,
					chapterTitle: "One feed",
					turns: [],
					finding: null,
				}
			: undefined,
	})
	await Array.fromAsync(chatReply?.replyParts ?? [])
	return {
		embeddedTexts: embedPrivateVectorsSpy.mock.calls.flatMap(([sentTexts]) => sentTexts),
		chatPrompts: chatModel.doStreamCalls.map((streamCall) => JSON.stringify(streamCall.prompt)),
	}
}

// each source file that sends a model text about a finding, and the step that sends it
const PLACEHOLDER_SENDERS_BY_FILE: Record<string, () => Promise<string[]>> = {
	"inspections/readFileBatch.ts": () => sendFileRequests("read", NUGET_FILES.get("nuget.config") ?? ""),
	"inspections/analyzeInspectionLeads.ts": () => sendFileRequests("analysis", NUGET_FILES.get("nuget.config") ?? ""),
	"inspections/inspectionFindingTurn.ts": sendFinderRequests,
	"inspections/inspectionSkillTurn.ts": sendSkillRequests,
	"inspections/readInspectionArchitecture.ts": sendArchitectureRequests,
	"inspections/judgeInspectionGuidance.ts": sendGuidanceRequests,
	"inspections/refreshProofTests.ts": sendProofRequests,
	"inspections/inspectionRecheckModel.ts": sendRecheckRequests,
	"inspections/writeInspectionFindingTitles.ts": sendTitleRequests,
	"inspections/rankInspectionFindings.ts": sendRankRequests,
	"inspections/updateInspectionFieldNotes.ts": sendFieldNoteRequests,
	"inspections/rankPackageFeatureAdoptions.ts": sendFeatureRankRequests,
}
const SPOKEN_NAME_SENDERS_BY_FILE: Record<string, () => Promise<string[]>> = {
	"inspections/inspectionPodcastEpisodeScript.ts": sendScriptRequests,
	"chat/retrieveInspection.ts": async () => (await sendChatRequests(false)).embeddedTexts,
	"chat/index.ts": async () => (await sendChatRequests(false)).chatPrompts,
	"chat/podcastReply.ts": async () => (await sendChatRequests(true)).chatPrompts,
}

// the shared call that the steps go through, and the chat's calls that read a conversation or a question alone
const OTHER_MODEL_CALLERS = [
	"inspections/schemaLockedInspectionCall.ts",
	"chat/agreement.ts",
	"chat/retrieveDocs.ts",
	"chat/suggestedReply.ts",
]

test.each(Object.entries(PLACEHOLDER_SENDERS_BY_FILE))(
	"%s sends the feed's placeholder",
	async (_sourcePath, sendStepRequests) => {
		const modelRequests = await sendStepRequests()
		for (const expectedText of [...Object.keys(serverNames), "stands for a private package server"]) {
			expect(modelRequests.at(-1)).toContain(expectedText)
		}
		expect(modelRequests.join("\n")).not.toMatch(PRIVATE_FEED_PATTERN)
		expect(modelRequests.join("\n")).not.toMatch(swiftSecrets)
	},
)

test.each(Object.entries(SPOKEN_NAME_SENDERS_BY_FILE))(
	"%s says the words for the feed",
	async (_sourcePath, sendStepRequests) => {
		const modelRequests = await sendStepRequests()
		expect(modelRequests).not.toBeEmpty()

		// each request says the words, with no placeholder and no private part
		for (const modelRequest of modelRequests) {
			expect(modelRequest).toContain("your private package server")
			expect(modelRequest).not.toMatch(SERVER_PLACEHOLDER_PATTERN)
			expect(modelRequest).not.toMatch(PRIVATE_FEED_PATTERN)
			expect(modelRequest).not.toMatch(swiftSecrets)
		}
	},
)

test("a private host that a person types into the chat reaches the model as written", async () => {
	const chatQuestion = "Is nuget.acme.example our only feed?"
	const { chatPrompts } = await sendChatRequests(false, chatQuestion)
	expect(chatPrompts.at(-1)).toContain(chatQuestion)
})

test("the steps above are every file of the inspections and the chat that calls a model", async () => {
	const modelCallPattern =
		/\b(?:sendSchemaLockedInspectionCall|generateText|streamText|generateObject|streamObject|embedVectors?|embedPrivateVectors|inspectModel)\(/

	// leave out the tests, whose stubs call a model of their own
	const modelCallers: string[] = []
	for await (const sourcePath of new Bun.Glob("{inspections,chat}/**/*.ts").scan(`${import.meta.dir}/..`)) {
		if (/\.(?:test|smoke)\.ts$|Test(?:Fixtures|Stub)\.ts$/.test(sourcePath)) {
			continue
		}

		// keep a file that sends a request itself
		if (modelCallPattern.test(await Bun.file(`${import.meta.dir}/../${sourcePath}`).text())) {
			modelCallers.push(sourcePath)
		}
	}

	// compare the callers with the two tables and the short list
	const checkedPaths = [
		...Object.keys(PLACEHOLDER_SENDERS_BY_FILE),
		...Object.keys(SPOKEN_NAME_SENDERS_BY_FILE),
		...OTHER_MODEL_CALLERS,
	]
	expect(modelCallers.toSorted()).toEqual(checkedPaths.toSorted())
})

// Follow the same masked tool path as a Skill review of a private repository.
async function sendSkillRequests() {
	const requests = stubModelTurns((request) =>
		hasReadFile(request) ? toStubTextTurn('{"answers":["N"],"affected":[]}') : toReadFileTurn("nuget.config"),
	)
	const files = new Map(NUGET_FILES)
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
	// Finish the independent pass before following the model's request for another file.
	const pass = toFreshInspectionFindingPass(10000)
	await findThenReview(options, { ...options, modelFiles: files, pass, savePass: async () => {} }, async (finder) => {
		pass.ending = { status: "finished", riskPlaces: [] }
		await finder.savePass(pass, 0)
		return pass
	})
	// Check the initial request and its masked tool reply.
	expect(requests).toHaveLength(2)
	return requests
}

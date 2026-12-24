// an inspection podcast episode's publish: each chapter's GitHub url at the pinned commit, the visuals drawn once from
// the snapshot and the architecture read, a finding whose file the snapshot lacks, and no snapshot read for a podcast
// episode with no finding chapter
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingType } from "@carlnotes/contracts/inspections"
import type { InspectionChapterKind, PodcastEpisodeChapterScript } from "@carlnotes/contracts/payloads"
import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import {
	restoreConnectionPool,
	stubConnectionPool,
	toNamedRow,
	toStoredJson,
	toStoredText,
} from "@carlnotes/db/connectionPoolStub"
import * as statusReadCaches from "@carlnotes/db/statusReadCaches"
import * as publishPodcastEpisode from "../podcast/publishPodcastEpisode"
import * as writePodcastEpisodeScript from "../podcast/writePodcastEpisodeScript"
import * as inspectionSnapshot from "./inspectionSnapshot"
import * as inspectionStages from "./inspectionStages"
import { toPinnedInspection } from "./pinnedInspectionTestFixtures"
import { PRIVATE_FEED, SERVER_PLACEHOLDER_PATTERN } from "./privateFeedTestFixtures"
import { publishInspectionPodcastEpisode } from "./publishInspectionPodcastEpisode"
import type { InspectionArchitecture } from "./readInspectionArchitecture"

// put back the connection pool and the module mocks after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the pinned Inspection of acme/shop at one commit
const PINNED_INSPECTION = toPinnedInspection()

// an architecture of two components in one group
const ARCHITECTURE: InspectionArchitecture = {
	components: [
		{ name: "Order API", role: "serves orders", filePaths: ["src/orders.ts"] },
		{ name: "Database", role: "stores orders", filePaths: [] },
	],
	edges: [{ from: "Order API", to: "Database", label: "reads orders" }],
	groups: [{ name: "Backend", componentNames: ["Order API", "Database"] }],
	riskPlaces: [],
}

// a saved script's chapter of a kind
const toScriptChapter = (
	chapterKind: InspectionChapterKind,
	inspectionFindingId?: string,
): PodcastEpisodeChapterScript => ({
	findingId: null,
	chapterKind,
	...(inspectionFindingId && { inspectionFindingId }),
	title: `${chapterKind} ${inspectionFindingId ?? ""}`.trim(),
	turns: [{ speaker: "host" as const, text: "Hello." }],
	parts: [{ turnCount: 1 }],
})

// a saved script with the given chapters in one segment
const toSavedScript = (chapters: PodcastEpisodeChapterScript[]): PodcastEpisodeScript => ({
	coldOpen: [],
	segments: [{ transition: [], chapters }],
	signOff: [],
})

// what a publish is given besides the Inspection and the highlights
const PUBLISH_OPTIONS = {
	podcastEpisodeId: "episode-1",
	encodedPodcastEpisode: { audioKey: "episode-1/audio.mp3", audioByteSize: 1, durationSeconds: 10, chapterTimes: [] },
	speechTier: "standard",
	chapterAttemptCounts: [1, 1, 1, 1],
	recordedChapterPositions: [0, 1],
}

// a file of 200 lines, each its own line number
const FILE_TEXT = Array.from({ length: 200 }, (_, i) => `line ${i + 1}`).join("\n")

// what a stubbed publish varies: the kind, the architecture read, and the first finding's file, type, sketch and the
// real names of its server placeholders
type StubPublishOptions = {
	inspectionKind?: InspectionKind
	inspectionArchitecture?: InspectionArchitecture
	filePath?: string
	fileText?: string
	findingType?: InspectionFindingType
	fixSketch?: string
	serverNames?: Record<string, string>
}

// stub the Inspection, its architecture read, its saved script, the narrated findings' rows, and the snapshot, and
// return the publish's spy and the snapshot's
function stubPublish(
	savedScript: PodcastEpisodeScript,
	{
		inspectionKind = "performance",
		inspectionArchitecture = ARCHITECTURE,
		filePath = "src/orders.ts",
		fileText = FILE_TEXT,
		findingType = "nPlusOneQuery",
		fixSketch,
		serverNames,
	}: StubPublishOptions = {},
): {
	publishSpy: ReturnType<typeof spyOn>
	snapshotSpy: ReturnType<typeof spyOn>
} {
	// the pinned Inspection, its architecture read, and its saved script
	spyOn(inspectionStages, "loadPinnedInspection").mockResolvedValue({ ...PINNED_INSPECTION, inspectionKind })
	spyOn(inspectionStages, "toPinnedCheckpointStore").mockReturnValue({
		read: async () => ({
			architecture: { read: inspectionArchitecture },
			pass: {
				findings: [
					{
						fingerprint: "order",
						filePath: "src/orders.ts",
						startLine: 18,
						endLine: 20,
						focusLine: 19,
						fixSketch: "Use the original page API",
					},
				],
			},
		}),
	} as never)
	spyOn(writePodcastEpisodeScript, "loadSavedPodcastEpisodeScript").mockResolvedValue({
		title: "Orders",
		description: null,
		script: savedScript,
	})

	// a finding in a 40 line range around line 150, and one in a file the snapshot lacks, with its sketch
	const storedFindings = [
		{
			id: "finding-1",
			fingerprint: "order",
			last_seen_inspection_id: "inspection-2",
			file_path: toStoredText(filePath),
			start_line: 130,
			end_line: 169,
			focus_line: 150,
			fix_sketch: toStoredText(fixSketch ?? null),
			finding_type: findingType,
			private_server_placeholders: toStoredJson(serverNames ?? null),
		},
		{
			id: "finding-2",
			fingerprint: "other",
			last_seen_inspection_id: "inspection-1",
			file_path: toStoredText("src/gone.ts"),
			start_line: 1,
			end_line: 3,
			focus_line: 2,
			fix_sketch: toStoredText("batch the reads"),
			finding_type: findingType,
		},
	]

	// return each row with the columns that the select names
	stubConnectionPool(({ text }) => {
		if (text.includes('from "topic_repositories"')) {
			return [["owner-1", null, "public", 7]]
		}
		return text.includes('from "inspection_findings"')
			? storedFindings.map((storedFinding) => toNamedRow(text, storedFinding))
			: []
	})

	// stub the snapshot of the first finding's file and the publish
	const snapshotSpy = spyOn(inspectionSnapshot, "readInspectionSnapshot").mockResolvedValue(
		new Map([[filePath, fileText]]),
	)
	const publishPodcastEpisodeSpy = spyOn(publishPodcastEpisode, "publishPodcastEpisode").mockResolvedValue("published")
	return { publishSpy: publishPodcastEpisodeSpy, snapshotSpy }
}

test("each finding chapter links its shown lines at the pinned commit and draws its own visual", async () => {
	// two finding chapters, one for each planned finding
	const savedScript = toSavedScript([toScriptChapter("finding", "finding-1"), toScriptChapter("finding", "finding-2")])
	const { publishSpy } = stubPublish(savedScript)
	const findingHighlights = { "finding-1": { nodeNames: ["Order API"], edges: [], motion: "repeat" as const } }
	await publishInspectionPodcastEpisode({ inspectionId: "inspection-1", findingHighlights, ...PUBLISH_OPTIONS })

	// the urls, with no planned Finding
	const publishOptions = publishSpy.mock.calls[0]?.[0] as publishPodcastEpisode.PublishPodcastEpisodeOptions
	expect(publishOptions.plannedFindings).toEqual([])
	expect(publishOptions.inspectionChapterSources).toEqual({
		findingUrls: {
			"finding-1": "https://github.com/acme/shop/blob/abc1234/src/orders.ts#L143-L157",
			"finding-2": "https://github.com/acme/shop/blob/abc1234/src/gone.ts#L1-L3",
		},
	})

	// the visuals in the chapters' order: the shown lines from the snapshot, none for a file it lacks, and the sketch
	const visualChapters = publishOptions.inspectionVisuals?.chapters ?? []
	expect(visualChapters.map(({ chapterKind }) => chapterKind)).toEqual(["finding", "finding"])
	expect(visualChapters[0]?.codeLines?.startLine).toBe(143)
	expect(visualChapters[0]?.codeLines?.focusSourceLine).toBe(150)
	expect(visualChapters[0]?.codeLines?.lines).toHaveLength(15)

	// the first chapter's highlight, and the second's sketch with no lines
	expect(visualChapters[0]?.motion).toBe("repeat")
	expect(visualChapters[0]?.highlight.nodeNames).toEqual(["Order API"])
	expect(visualChapters[1]).toMatchObject({ filePath: "src/gone.ts", codeLines: null, fixSketch: "batch the reads" })
})

test("a podcast episode of the architecture chapter alone reads no snapshot", async () => {
	// the architecture chapter of an Inspection with no finding to narrate
	const savedScript = toSavedScript([toScriptChapter("architecture")])
	const { publishSpy, snapshotSpy } = stubPublish(savedScript)
	await publishInspectionPodcastEpisode({
		inspectionId: "inspection-1",
		findingHighlights: {},
		...PUBLISH_OPTIONS,
		recordedChapterPositions: [0],
	})

	// no snapshot read, and no url
	expect(snapshotSpy).not.toHaveBeenCalled()
	const publishOptions = publishSpy.mock.calls[0]?.[0] as publishPodcastEpisode.PublishPodcastEpisodeOptions
	expect(publishOptions.inspectionChapterSources?.findingUrls).toEqual({})
})

test("a newer inspection cannot move a recorded upgrade chapter to different lines", async () => {
	// The current row moved to line 150. The recording belongs to the earlier commit.
	const savedScript = toSavedScript([toScriptChapter("finding", "finding-1"), toScriptChapter("finding", "finding-2")])
	const { publishSpy } = stubPublish(savedScript, { inspectionKind: "upgrades" })
	await publishInspectionPodcastEpisode({ inspectionId: "inspection-1", findingHighlights: {}, ...PUBLISH_OPTIONS })
	const published = publishSpy.mock.calls[0]?.[0] as publishPodcastEpisode.PublishPodcastEpisodeOptions
	expect(published.inspectionChapterSources?.findingUrls["finding-1"]).toBe(
		"https://github.com/acme/shop/blob/abc1234/src/orders.ts#L18-L20",
	)
	expect(published.inspectionVisuals?.chapters[0]).toMatchObject({
		codeLines: { focusSourceLine: 19 },
		fixSketch: "Use the original page API",
	})
})

test.each(["security", "performance"] as const)(
	"%s publishes the chapter links with a redacted still and sketch",
	async (inspectionKind) => {
		// a committed key at line 150 of the first finding's file, and in its sketch
		const paymentKey = ["sk", "live", "51Hq8ZtLkPq2Vb7XmN3wRcY4"].join("_")
		const fileLines = FILE_TEXT.split("\n")
		fileLines[149] = `const PAYMENT_API_KEY = "${paymentKey}"`
		const savedScript = toSavedScript([
			toScriptChapter("finding", "finding-1"),
			toScriptChapter("finding", "finding-2"),
		])
		const { publishSpy } = stubPublish(savedScript, {
			inspectionKind,
			fileText: fileLines.join("\n"),
			findingType: inspectionKind === "security" ? "hardcodedSecret" : "modelCallWithoutDeadline",
			fixSketch: `// remove "${paymentKey}" and read the key from the environment`,
		})
		await publishInspectionPodcastEpisode({ inspectionId: "inspection-1", findingHighlights: {}, ...PUBLISH_OPTIONS })

		// each narrated issue keeps its link to the shown lines
		const publishOptions = publishSpy.mock.calls[0]?.[0] as publishPodcastEpisode.PublishPodcastEpisodeOptions
		expect(publishOptions.inspectionChapterSources?.findingUrls).toEqual({
			"finding-1": "https://github.com/acme/shop/blob/abc1234/src/orders.ts#L143-L157",
			"finding-2": "https://github.com/acme/shop/blob/abc1234/src/gone.ts#L1-L3",
		})

		// the stored still shows the key redacted and every other line as it is, and nothing stored holds the key
		const [keyChapter] = publishOptions.inspectionVisuals?.chapters ?? []
		expect(keyChapter?.codeLines?.lines[7]).toBe('const PAYMENT_API_KEY = "••••RcY4"')
		expect(keyChapter?.codeLines?.lines[6]).toBe("line 149")
		expect(keyChapter?.fixSketch).toBe('// remove "••••RcY4" and read the key from the environment')
		expect(JSON.stringify(publishOptions)).not.toContain(paymentKey)
	},
)

test.each(["quality", "performance"] as const)(
	"a %s film shows a private feed's real address without its credential, and its diagram names no server",
	async (inspectionKind) => {
		// the feed at line 150 of a package file, its placeholder in the sketch, and its placeholder in a component's
		// name
		const fileLines = FILE_TEXT.split("\n")
		fileLines[149] = `<add key="acme" value="${PRIVATE_FEED.writtenAddress}" />`
		const feedComponent = {
			name: `Packages at ${PRIVATE_FEED.placeholderAddress}`,
			role: "serves packages",
			filePaths: [],
		}
		const savedScript = toSavedScript([toScriptChapter("finding", "finding-1")])
		const { publishSpy } = stubPublish(savedScript, {
			inspectionKind,
			inspectionArchitecture: { ...ARCHITECTURE, components: [...ARCHITECTURE.components, feedComponent] },
			filePath: "nuget.config",
			fileText: fileLines.join("\n"),
			fixSketch: `<add key="acme" value="${PRIVATE_FEED.placeholderAddress}" />`,
			serverNames: PRIVATE_FEED.serverNames,
		})
		await publishInspectionPodcastEpisode({
			inspectionId: "inspection-1",
			findingHighlights: {},
			...PUBLISH_OPTIONS,
			recordedChapterPositions: [0],
		})

		// the still and the sketch show the real address, and the diagram says "your private package server"
		const publishOptions = publishSpy.mock.calls[0]?.[0] as publishPodcastEpisode.PublishPodcastEpisodeOptions
		const [feedChapter] = publishOptions.inspectionVisuals?.chapters ?? []
		expect(feedChapter?.codeLines?.lines[7]).toBe(
			'<add key="acme" value="https://[hidden]@nuget.acme.example/v3/index.json" />',
		)
		expect(feedChapter?.fixSketch).toBe(`<add key="acme" value="${PRIVATE_FEED.realAddress}" />`)
		expect(feedChapter?.d2Texts.join("\n")).toContain("Packages at your private package server")

		// nothing stored holds the credential or a placeholder
		expect(JSON.stringify(publishOptions)).not.toContain("kettle")
		expect(JSON.stringify(publishOptions)).not.toMatch(SERVER_PLACEHOLDER_PATTERN)
	},
)

test("completion locks the Topic before the Inspection and stops if the Topic is gone", async () => {
	spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	let isTopicPresent = true
	const inspectionCompletionQueries = stubConnectionPool(({ text }) =>
		text.includes('from "topics"') && isTopicPresent ? [["topic-1"]] : [],
	)
	await inspectionStages.succeedInspection(PINNED_INSPECTION)

	// lock the Topic for the journal entry before locking the Inspection
	const topicLockIndex = inspectionCompletionQueries.findIndex(
		({ text }) => text.includes('from "topics"') && text.includes("for key share"),
	)
	const inspectionUpdateIndex = inspectionCompletionQueries.findIndex(({ text }) =>
		text.startsWith('update "inspections"'),
	)
	expect(topicLockIndex).toBeGreaterThan(-1)
	expect(inspectionUpdateIndex).toBeGreaterThan(topicLockIndex)

	// a queued completion that wakes after deletion finds no Topic to publish under
	isTopicPresent = false
	await inspectionStages.succeedInspection(PINNED_INSPECTION)
	expect(inspectionCompletionQueries.filter(({ text }) => text.startsWith('update "inspections"'))).toHaveLength(1)
})

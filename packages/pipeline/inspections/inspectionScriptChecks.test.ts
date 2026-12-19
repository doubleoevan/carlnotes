// the inspection script checks: the never-read-aloud and component checks by turn, the highlight check, the repair of a
// third draft that removes failing turns and fails the script once a part has no turn left, so no chapter is ever
// dropped, and the script check that the chapters are the planned ones in order
import { describe, expect, test } from "bun:test"
import { writeCheckedScriptDraft } from "../podcast/generatePodcastEpisodeScript"
import { RejectedScriptError } from "../podcast/podcastEpisodeScript"
import type { InspectionChapterDraft, InspectionTurn } from "./inspectionPodcastEpisodeScript"
import {
	type CheckedInspectionChapter,
	findingChapterTitle,
	toArchitectureNames,
	toChapterMappingFailureReason,
	toCheckedInspectionChapter,
	toCheckedInspectionOutline,
	toRefusedSpokenToken,
	toTurnFailureReason,
} from "./inspectionScriptChecks"
import type { PlannedInspectionChapter } from "./planInspectionPodcastEpisode"
import type { InspectionArchitecture } from "./readInspectionArchitecture"

// an architecture of two components joined by one edge
const ARCHITECTURE: InspectionArchitecture = {
	components: [
		{ name: "Order API", role: "serves orders", filePaths: ["src/orders.ts"] },
		{ name: "Database", role: "stores orders", filePaths: [] },
	],
	edges: [{ from: "Order API", to: "Database", label: "reads orders" }],
	groups: [{ name: "Backend", componentNames: ["Order API", "Database"] }],
	riskPlaces: [],
}
const ARCHITECTURE_NAMES = toArchitectureNames(ARCHITECTURE)

// the planned chapters the drafts are written for: two finding chapters, and the architecture chapter of an
// Inspection with no finding to narrate
const FINDING_CHAPTER: PlannedInspectionChapter = {
	chapterKind: "finding",
	minutes: 5,
	inspectionFindingId: "inspection-finding-1",
}
const SECOND_FINDING_CHAPTER: PlannedInspectionChapter = {
	chapterKind: "finding",
	minutes: 3,
	inspectionFindingId: "inspection-finding-2",
}
const ARCHITECTURE_CHAPTER: PlannedInspectionChapter = { chapterKind: "architecture", minutes: 5 }

// a host's turn of the finding chapter that names the Order API
const toFindingTurn = (text: string, turn: Partial<InspectionTurn> = {}): InspectionTurn => ({
	speaker: "host",
	text,
	componentNames: ["Order API"],
	...turn,
})

// a finding chapter draft of three parts, with the given turns in its problem part
const toFindingChapterDraft = (problemTurns: InspectionTurn[]): InspectionChapterDraft => ({
	parts: [
		{ turns: [toFindingTurn("The order list sits in the Order API.")] },
		{ turns: problemTurns },
		{ turns: [toFindingTurn("Read the customers in one query.")] },
	],
	highlight: { componentNames: ["Order API"], edges: [{ from: "Order API", to: "Database" }], motion: "repeat" },
})

// check a finding chapter draft in the middle of the episode
const checkFindingChapter = (
	chapterDraft: InspectionChapterDraft,
	isLastScriptDraft: boolean,
): CheckedInspectionChapter =>
	toCheckedInspectionChapter({
		chapterDraft,
		plannedChapter: FINDING_CHAPTER,
		architecture: ARCHITECTURE,
		isFirstChapter: false,
		isLastChapter: false,
		isLastScriptDraft,
	})

describe("the never-read-aloud check", () => {
	test("a path, a file name, a long identifier, and a backtick are refused", () => {
		// paths and file names
		expect(toRefusedSpokenToken("It lives in src/orders.ts, see?")).toBe("src/orders.ts")
		expect(toRefusedSpokenToken("Look under app/server/routes now.")).toBe("app/server/routes")
		expect(toRefusedSpokenToken("The orders.ts file does it.")).toBe("orders.ts")

		// long identifiers and code
		expect(toRefusedSpokenToken("Then loadCustomerOrdersForUser runs.")).toBe("loadCustomerOrdersForUser")
		expect(toRefusedSpokenToken("Then load_customer_orders_by_id runs.")).toBe("load_customer_orders_by_id")
		expect(toRefusedSpokenToken("Call `list` there.")).toBe("`")
	})

	test("and/or, 24/7, a short identifier, and the time of day pass", () => {
		expect(toRefusedSpokenToken("It runs 24/7, and/or on demand.")).toBeNull()
		expect(toRefusedSpokenToken("The listOrders function is short.")).toBeNull()
		expect(toRefusedSpokenToken("It peaks at 9 a.m. every day.")).toBeNull()
	})
})

describe("the turn checks", () => {
	test("a turn that names a component outside the architecture read fails", () => {
		const turn = toFindingTurn("The cache hides it.", { componentNames: ["Cache"] })
		expect(toTurnFailureReason(turn, ARCHITECTURE_NAMES)).toContain('"Cache"')
	})

	test("a turn with a path or a 24 character identifier fails", () => {
		const pathTurn = toFindingTurn("It is in src/orders.ts.")
		const identifierTurn = toFindingTurn("The loadCustomerOrdersByIds call loops.")
		expect(toTurnFailureReason(pathTurn, ARCHITECTURE_NAMES)).toContain("never read aloud")
		expect(toTurnFailureReason(identifierTurn, ARCHITECTURE_NAMES)).toContain("never read aloud")
	})

	test("a turn of known components, or of none, passes", () => {
		expect(toTurnFailureReason(toFindingTurn("It loops."), ARCHITECTURE_NAMES)).toBeNull()
		expect(toTurnFailureReason(toFindingTurn("Huh.", { componentNames: [] }), ARCHITECTURE_NAMES)).toBeNull()
	})
})

describe("a chapter draft", () => {
	test("a highlight that names an edge the read does not hold rejects an earlier draft", () => {
		const chapterDraft = toFindingChapterDraft([toFindingTurn("It loops.")])
		const highlight = { componentNames: ["Order API"], edges: [{ from: "Database", to: "Order API" }], motion: "flow" }
		expect(() => checkFindingChapter({ ...chapterDraft, highlight } as InspectionChapterDraft, false)).toThrow(
			RejectedScriptError,
		)
	})

	test("a finding chapter keeps its other turns after three drafts", async () => {
		// every draft has one turn with a backtick among two good ones
		const chapterDraft = toFindingChapterDraft([toFindingTurn("It loops."), toFindingTurn("Call `list` there.")])
		let draftCount = 0
		const checkedChapter = await writeCheckedScriptDraft(async ({ isLastScriptDraft }) => {
			draftCount++
			return checkFindingChapter(chapterDraft, isLastScriptDraft)
		})
		expect(draftCount).toBe(3)
		expect(checkedChapter?.partTurns.map((turns) => turns.map((turn) => turn.text))).toEqual([
			["The order list sits in the Order API."],
			["It loops."],
			["Read the customers in one query."],
		])
	})

	test("a last draft that leaves a part with no turn fails the script, because no chapter is dropped", () => {
		// the problem part's one turn names a component the read does not list
		const chapterDraft = toFindingChapterDraft([toFindingTurn("The cache too.", { componentNames: ["Cache"] })])
		expect(() => checkFindingChapter(chapterDraft, true)).toThrow(
			"the finding chapter has a part with no turn left after its checks",
		)
	})

	test("a draft whose turns name no file and no symbol keeps every turn, in the stored script's shape", () => {
		// the drafts that dropped the inifinichat readAppointments chapter named no code on any turn
		const keptChapter = checkFindingChapter(toFindingChapterDraft([toFindingTurn("It loops.")]), true)
		expect(keptChapter.partTurns.map((turns) => turns.length)).toEqual([1, 1, 1])
		expect(keptChapter.partTurns[1]).toEqual([{ speaker: "host", text: "It loops." }])
		expect(keptChapter.highlight).toEqual({
			nodeNames: ["Order API"],
			edges: [{ from: "Order API", to: "Database" }],
			motion: "repeat",
		})
	})

	test("an architecture chapter is kept after three drafts with its failing turns removed", async () => {
		// one turn names a component the read does not list
		const chapterDraft: InspectionChapterDraft = {
			coldOpen: [{ speaker: "host", text: "This is Health Code, the CarlNotes Performance podcast for shop." }],
			parts: [
				{
					turns: [
						{ speaker: "host", text: "The Order API reads the Database.", componentNames: ["Order API", "Database"] },
						{ speaker: "cohost", text: "And the queue?", componentNames: ["Queue"] },
					],
				},
			],
		}
		const checkedChapter = await writeCheckedScriptDraft(({ isLastScriptDraft }) =>
			Promise.resolve(
				toCheckedInspectionChapter({
					chapterDraft,
					plannedChapter: ARCHITECTURE_CHAPTER,
					architecture: ARCHITECTURE,
					isFirstChapter: true,
					isLastChapter: false,
					isLastScriptDraft,
				}),
			),
		)
		expect(checkedChapter?.partTurns).toEqual([[{ speaker: "host", text: "The Order API reads the Database." }]])
		expect(checkedChapter?.coldOpen).toHaveLength(1)
	})
})

test("keep filenames out of repaired finding titles", () => {
	// Reject short and multi-dot file names in both title sources.
	expect(toRefusedSpokenToken("a.json")).toBe("a.json")
	expect(toRefusedSpokenToken("tsconfig.app.json")).toBe("tsconfig.app.json")
	expect(findingChapterTitle(undefined, "Repeated reads of src/orders.ts delay checkout")).toBe("What needs attention")
	expect(findingChapterTitle("Read a.json", "Orders load twice")).toBe("Orders load twice")
})

test("repair missing and refused chapter titles on the last draft", () => {
	// a refused title and a missing one of two finding chapters
	const outline = {
		title: "Orders loop",
		description: "Carl and Vienna talk about orders.",
		chapterTitles: ["src/a.ts"],
	}
	const plannedChapters: PlannedInspectionChapter[] = [FINDING_CHAPTER, SECOND_FINDING_CHAPTER]
	expect(() => toCheckedInspectionOutline({ outline, plannedChapters, isLastScriptDraft: false })).toThrow(
		RejectedScriptError,
	)
	expect(toCheckedInspectionOutline({ outline, plannedChapters, isLastScriptDraft: true }).chapterTitles).toEqual([
		"What needs attention",
		"What needs attention",
	])

	// Reject generic model titles even on the last draft.
	const titles = new Map([
		["inspection-finding-1", "The orders loop"],
		["inspection-finding-2", "Duplicate receipts"],
	])
	const checked = toCheckedInspectionOutline({
		outline: { ...outline, title: "Quality Inspection", chapterTitles: ["Issue 1", "issue #2"] },
		plannedChapters,
		findingTitles: titles,
		isLastScriptDraft: true,
	})
	expect(checked.chapterTitles).toEqual([...titles.values()])
	expect(checked.title).toBe("The orders loop")
	// Keep chapter titles longer than the episode title limit.
	const longTitle = "A".repeat(70)
	const repaired = toCheckedInspectionOutline({
		outline: { ...outline, title: "Quality Inspection", chapterTitles: [longTitle] },
		plannedChapters: [FINDING_CHAPTER],
		isLastScriptDraft: true,
	})
	expect(repaired.chapterTitles).toEqual([longTitle])
	expect(repaired.title.length).toBeLessThanOrEqual(60)
	// the architecture chapter of an Inspection with no finding to narrate
	const architectureOutline = { ...outline, chapterTitles: [] }
	const architectureTitles = toCheckedInspectionOutline({
		outline: architectureOutline,
		plannedChapters: [ARCHITECTURE_CHAPTER],
		isLastScriptDraft: true,
	}).chapterTitles
	expect(architectureTitles).toEqual(["How it is built"])
})

describe("the script check", () => {
	test("chapters that are the planned ones in order pass", () => {
		// two finding chapters, each with its planned finding
		const scriptChapters = [
			{ chapterKind: "finding" as const, inspectionFindingId: "inspection-finding-1" },
			{ chapterKind: "finding" as const, inspectionFindingId: "inspection-finding-2" },
		]
		expect(toChapterMappingFailureReason([FINDING_CHAPTER, SECOND_FINDING_CHAPTER], scriptChapters)).toBeNull()

		// the architecture chapter alone
		const architectureChapters = [{ chapterKind: "architecture" as const }]
		expect(toChapterMappingFailureReason([ARCHITECTURE_CHAPTER], architectureChapters)).toBeNull()
	})

	test("a planned finding with no chapter, or chapters out of order, fail", () => {
		// the inifinichat script: two planned findings and one finding chapter
		const plannedChapters = [FINDING_CHAPTER, SECOND_FINDING_CHAPTER]
		const missingChapter = [{ chapterKind: "finding" as const, inspectionFindingId: "inspection-finding-2" }]
		expect(toChapterMappingFailureReason(plannedChapters, missingChapter)).toBe(
			"the script has 1 chapters for 2 planned chapters",
		)

		// the two finding chapters swapped
		const swappedChapters = [
			{ chapterKind: "finding" as const, inspectionFindingId: "inspection-finding-2" },
			{ chapterKind: "finding" as const, inspectionFindingId: "inspection-finding-1" },
		]
		expect(toChapterMappingFailureReason(plannedChapters, swappedChapters)).toBe(
			"chapter 1 is not the planned finding chapter of Inspection Finding inspection-finding-1",
		)
	})
})

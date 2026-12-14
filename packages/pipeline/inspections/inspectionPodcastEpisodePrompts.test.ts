// the inspection podcast episode's prompts: each fills every placeholder, fences the repository's and the findings'
// text, splices the inspection hosts, names the show Health Code with the repository and the kind in spoken words,
// gives a reopened finding's note and the counts to the chapter they belong in, and names an AI guardrails or Worker
// reliability finding's subject
import { expect, test } from "bun:test"
import { toUntrustedFences } from "@carlnotes/models/prompts/untrustedFenceTestFixtures"
import {
	buildInspectionChapterPrompt,
	buildInspectionOutlinePrompt,
	toInspectionReadScope,
	toShowNameValues,
} from "./inspectionPodcastEpisodePrompts"
import type { InspectionScriptInput } from "./inspectionPodcastEpisodeScript"
import { OUTLINE, SCRIPT_INPUT } from "./inspectionPodcastEpisodeScriptTestFixtures"

test("the outline prompt fills every placeholder and fences the repository and the findings", async () => {
	// every placeholder filled, with the hosts and the counts unfenced
	const { prompt } = await buildInspectionOutlinePrompt(SCRIPT_INPUT)
	expect(prompt).not.toContain("{{")
	expect(prompt).toContain("Carl has read")
	expect(prompt).toContain("fixed: 2, new: 0, still open: 0, reopened: 1")

	// the repository, the findings, and the modules left out fenced
	const fencedText = toUntrustedFences(prompt)
		.map((fence) => fence.value)
		.join("\n")
	expect(fencedText).toContain("acme/shop")
	expect(fencedText).toContain("Reads each order's customer in its own query.")
	expect(fencedText).toContain("apps/admin")
	expect(fencedText).toContain("- Order lists are read in src/orders.ts through one query per page.")
})

test("the show is Health Code, and chapter 1's cold open starts with its name in spoken words", async () => {
	// the outline's prompt and the first chapter's
	const [{ prompt: outlinePrompt }, { prompt: chapterPrompt }] = await Promise.all([
		buildInspectionOutlinePrompt(SCRIPT_INPUT),
		buildInspectionChapterPrompt({ ...SCRIPT_INPUT, outline: OUTLINE, chapterIndex: 0 }),
	])

	// both name the show, its hosts host it, and no prompt names Coffee Break, read as one line of words
	const [outlineWords, chapterWords] = [outlinePrompt, chapterPrompt].map((prompt) => prompt.replace(/\s+/g, " "))
	for (const words of [outlineWords, chapterWords]) {
		expect(words).toContain("one episode of Health Code, the CarlNotes performance podcast for shop")
		expect(words).toContain("Carl and Vienna host Health Code, the CarlNotes performance podcast for shop.")
		expect(words).not.toContain("Coffee Break")
	}
	expect(chapterWords).toContain(
		'exactly this sentence: "This is Health Code, the CarlNotes Performance podcast for shop."',
	)
})

test("the opening names the inspection type before the spoken repository name", async () => {
	// Use the display name for multiword kinds and omit the repository owner.
	for (const [inspectionKind, label] of [
		["quality", "Code Quality"],
		["upgrades", "Tech Stack"],
		["security", "Security"],
	] as const) {
		const { prompt } = await buildInspectionChapterPrompt({
			...SCRIPT_INPUT,
			inspectionKind,
			repositoryName: "acme/bean-market",
			outline: OUTLINE,
			chapterIndex: 0,
		})
		expect(prompt).toContain(`This is Health Code, the CarlNotes ${label} podcast for bean market.`)
	}
})

test("the show's repository name drops the owner and reads its punctuation and humps as spaces", () => {
	// the name with no owner, and with its dots, underscores, dashes, and humps read as spaces
	const toSpokenName = (repositoryName: string): string =>
		toShowNameValues("performance", repositoryName).spokenRepositoryName
	expect(toSpokenName("doubleoevan/carlnotes")).toBe("carlnotes")
	expect(toSpokenName("vercel/next.js")).toBe("next js")
	expect(toSpokenName("acme/order_service-v2")).toBe("order service v2")
	expect(toSpokenName("acme/orderServiceApi")).toBe("order Service Api")

	// a name of no letter or digit, and the kind's word in lowercase
	expect(toSpokenName("acme/---")).toBe("repository")
	expect(toShowNameValues("performance", "acme/shop").inspectionKindWord).toBe("performance")
})

test("the hosts say Carl read the picked modules if the inspection left a module out, and the whole repository if not", async () => {
	// an inspection that left a module out
	const { prompt: pickedModulesPrompt } = await buildInspectionOutlinePrompt(SCRIPT_INPUT)
	expect(pickedModulesPrompt).toContain("Carl has read only the modules the topic follower picked at one commit")

	// an inspection of the whole repository
	const wholeRepositoryInput = { ...SCRIPT_INPUT, plan: { ...SCRIPT_INPUT.plan, leftOutModulePaths: [] } }
	const { prompt: wholeRepositoryPrompt } = await buildInspectionOutlinePrompt(wholeRepositoryInput)
	expect(wholeRepositoryPrompt).toContain("Carl has read the whole repository at one commit")
	expect(toInspectionReadScope({ leftOutModulePaths: ["apps/web"] })).not.toBe(
		toInspectionReadScope({ leftOutModulePaths: [] }),
	)
})

test("a Security podcast episode's prompts name each weakness and its fix and forbid attack detail and secret values", async () => {
	// the outline's and the first chapter's prompts of an incremental Security inspection with its counts
	const securityInput = {
		...SCRIPT_INPUT,
		inspectionKind: "security" as const,
		inspectionUpdate: { commitCount: 3, areas: ["billing"] },
	}
	const [{ prompt: outlinePrompt }, { prompt: chapterPrompt }] = await Promise.all([
		buildInspectionOutlinePrompt(securityInput),
		buildInspectionChapterPrompt({ ...securityInput, outline: OUTLINE, chapterIndex: 0 }),
	])

	// both include the hosts' Security rules, what changed since the last success, and the counts
	const [outlineWords, chapterWords] = [outlinePrompt, chapterPrompt].map((scriptPrompt) =>
		scriptPrompt.replace(/\s+/g, " "),
	)
	for (const promptWords of [outlineWords, chapterWords]) {
		expect(promptWords).toContain("In a Security inspection both hosts explain each weakness by who could reach it")
		expect(promptWords).toContain(
			"They never give a working exploit, a payload, an attack string or the steps of an attack",
		)
		expect(promptWords).toContain("They never say a key, token or password or any part of one, even a redacted one.")
		expect(promptWords).toContain("fixed: 2, new: 0, still open: 0, reopened: 1")
		expect(promptWords).toContain('"commitCount":3')
	}

	// the title rule, and the chapter's rule that a Security inspection never claims the code is secure
	expect(outlineWords).toContain("never by how to attack it and never with a key, token or password")
	expect(chapterWords).toContain("He says the inspection is not a penetration test and never says the code is secure")
})

test("a Topic with no field notes gets no field notes block in either prompt", async () => {
	// the outline's and a chapter's prompts with no field notes
	const noFieldNotesInput = { ...SCRIPT_INPUT, fieldNotes: [] }
	const [{ prompt: outlinePrompt }, { prompt: chapterPrompt }] = await Promise.all([
		buildInspectionOutlinePrompt(noFieldNotesInput),
		buildInspectionChapterPrompt({ ...noFieldNotesInput, outline: OUTLINE, chapterIndex: 0 }),
	])

	// neither names what Carl already knows
	for (const prompt of [outlinePrompt, chapterPrompt]) {
		expect(prompt).not.toContain("{{")
		expect(prompt).not.toContain("What Carl already knows about this repository")
	}
})

test("the first chapter's prompt gives its finding with its note and the architecture as background alone", async () => {
	const { prompt } = await buildInspectionChapterPrompt({ ...SCRIPT_INPUT, outline: OUTLINE, chapterIndex: 0 })
	expect(prompt).not.toContain("{{")
	expect(prompt).toContain("This chapter is the finding chapter.")
	expect(prompt).toContain('When Carl means himself, he says "I", "me" or "my"')
	expect(prompt).toContain("preserve names in direct quotes")

	// the finding's fields and the architecture's risk place and module left out fenced
	const fencedText = toUntrustedFences(prompt)
		.map((fence) => fence.value)
		.join("\n")
	expect(fencedText).toContain("note: fixed at abc1234, back at def5678")
	expect(fencedText).toContain("kind: n plus one query")
	expect(fencedText).toContain("- src/cart.ts: the cart reads every row")
	expect(fencedText).toContain("- apps/admin")

	// the other finding and the sign-off's material are left to the last chapter
	expect(fencedText).not.toContain("Sorts every order on each search.")
	expect(fencedText).not.toContain("Loads every cart row.")
})

test("the last chapter's prompt lists the narrated findings and the dismissed mention for its sign-off", async () => {
	// the last chapter's prompt, which ends on the restated task
	const { prompt } = await buildInspectionChapterPrompt({ ...SCRIPT_INPUT, outline: OUTLINE, chapterIndex: 1 })
	expect(prompt.trimEnd().endsWith(">")).toBe(false)
	expect(prompt).toContain("This chapter is the finding chapter.")
	expect(prompt).not.toMatch(/patterns chapter|filePath|symbolName/)

	// its own finding, both narrated findings, and the dismissed mention fenced
	const fencedText = toUntrustedFences(prompt)
		.map((fence) => fence.value)
		.join("\n")
	expect(fencedText).toContain("what goes wrong: Sorts every order on each search.")
	expect(fencedText).toContain("- high impact, n plus one query: Reads each order's customer in its own query.")
	expect(fencedText).toContain("- medium impact, unbounded fan out: Sorts every order on each search.")
	expect(fencedText).toContain("- unbounded query: Loads every cart row.")
})

test("the outline and both planned chapters carry the verified Performance subject names", async () => {
	const input: InspectionScriptInput = {
		...SCRIPT_INPUT,
		inspectionFindings: SCRIPT_INPUT.inspectionFindings.map((finding, index) => ({
			...finding,
			findingType: index === 0 ? "unboundedModelConcurrency" : index === 1 ? "sharedWorkerPool" : finding.findingType,
		})),
	}
	const outline = await buildInspectionOutlinePrompt(input)
	for (const [chapterIndex, name] of ["AI guardrails", "Worker reliability"].entries()) {
		const segment = await buildInspectionChapterPrompt({ ...input, chapterIndex, outline: OUTLINE })
		for (const { prompt } of [outline, segment]) {
			expect(
				toUntrustedFences(prompt)
					.map((fence) => fence.value)
					.join("\n"),
			).toContain(name)
			expect(prompt).not.toContain("{{")
		}
	}
})

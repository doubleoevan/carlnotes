// Check cleanup against the component entry points and hidden consumers.

import { expect, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { readComponentScripts } from "./componentFiles"
import { toInspectableFiles } from "./inspectableFiles"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import {
	buildInspectionFindingPassPrompts,
	buildInspectionFindingsPrompt,
	writeInspectionSubjectTask,
} from "./inspectionFindingPrompts"
import { toInspectionReadNeighbors } from "./inspectionReadNeighbors"
import { verifyStoredEvidence } from "./inspectionRecheckEvidence"
import { toStoredInspectionFinding } from "./inspectionRecheckTestFixtures"
import { toStoredInspectionMap } from "./inspectionRepositoryMap"
import { inspectionSubjectPaths } from "./inspectionScopes"
import { readSourceBatch } from "./inspectionSourceReader"
import { validateInspectionFindingCandidates } from "./inspectionStaticChecks"
import { readAvailableSource } from "./readAvailableSource"
import { listTestQualityLeads, readTestMap, readTestSource, runTestSecurityChecks } from "./sourceReadTestFixtures"
import { verifyInspectionFinding } from "./verifyInspectionFinding"
import { REPORT } from "./verifyInspectionFindingTestFixtures"

test("an unused component needs a traceable application without a hidden loader", async () => {
	const files = new Map([
		["src/main.ts", "import Page from './App.vue'; mount(Page)"],
		["src/App.vue", "<template>Title</template>"],
		["src/old.vue", "<template>Unused</template>"],
	])
	const unused = async (): Promise<string[]> =>
		(await listTestQualityLeads(files)).filter((lead) => lead.startsWith("noStaticCallers"))
	expect(await unused()).toEqual([expect.stringContaining("src/old.vue")])

	// Keep a component loaded by a file pattern.
	files.set("src/main.ts", "import.meta.glob('./*.vue')")
	expect(await unused()).toEqual([])
})

test("a glob can match part of a filename without hiding unrelated folders", async () => {
	// Keep the matching folder in scope and check a sibling file separately.
	const files = new Map([
		["src/main.ts", "import.meta.glob( './cards/Order*.vue' )"],
		["src/cards/OrderCard.vue", "<template>loaded</template>"],
		["src/old.vue", "<template>unused</template>"],
	])
	const leads = await listTestQualityLeads(files)
	expect(leads.filter((lead) => lead.startsWith("noStaticCallers"))).toEqual([expect.stringContaining("src/old.vue")])
})

test("an implicit registration stays inside its package", async () => {
	const files = new Map([
		["kit/package.json", '{"dependencies":{"nuxt":"4"}}'],
		["kit/pages/Home.vue", "<template>home</template>"],
		["shop/package.json", "{}"],
		["shop/main.ts", "mount()"],
		["shop/Abandoned.vue", "<template>unused</template>"],
	])
	const leads = await listTestQualityLeads(files)
	expect(leads.some((lead) => lead.startsWith("noStaticCallers") && lead.includes("Abandoned.vue"))).toBe(true)
})

test("a large template between two short scripts preserves positions without counting as script", () => {
	const template = `<template>${"<p/>\n".repeat(1250)}</template>`
	const { sourceCode, scriptLineCount } = readComponentScripts(
		"App.vue",
		`<script>const title=1</script>${template}<script setup>useTitle(title)</script>`,
	)
	expect(scriptLineCount).toBe(2)
	expect(sourceCode.split("\n")[1250]).toContain("useTitle")
})

test("a row request outside the subject scope stays out of the observation too", () => {
	const subject = "frontendRenderingAndBundle"
	const candidate = {
		subject,
		entry: "Page.vue",
		path: "Page.vue",
		line: 2,
		checkName: "loopQuery",
		queryPath: "private/Row.vue",
		queryLine: 4,
		checkObservation: "Row starts a request in private/Row.vue at line 4",
	} as const
	const task = writeInspectionSubjectTask({
		pass: toFreshInspectionFindingPass(1),
		isCombinedSubjectRead: true,
		scopePaths: ["Page.vue"],
		inspectionFindingCandidatesBySubject: new Map([[subject, [candidate]]]),
		subjectTemplate: "{{subject}} {{sessionEndRule}} {{coverage}}",
		sessionEndRule: "",
		inspectionSubjects: [subject],
	})
	expect(task).toContain("loopQuery")
	expect(task).not.toContain("private/Row.vue")
})

test("a component that prints raw HTML keeps every Security candidate of its repository", async () => {
	const componentFiles = new Map([
		["package.json", '{"dependencies":{"nuxt":"4.4.2","svelte":"5.40.0"}}'],
		["pages/Note.vue", '<script setup>const note = useNote()</script>\n<template><p v-html="note" /></template>'],
		["src/Note.svelte", "<script>let { note } = $props()</script>\n{@html note}"],
		[
			"server/api/orders.ts",
			"export default defineEventHandler(async (event) => {\n\tconst { host } = getQuery(event)\n\treturn $fetch(host)\n})",
		],
	])
	const securityCandidates = await runTestSecurityChecks(componentFiles)

	// run the check of the app, which drops the whole scan if one candidate does not say what it found
	validateInspectionFindingCandidates(componentFiles, securityCandidates)
	expect(securityCandidates.map(({ path, line, checkObservation }) => `${path}:${line} ${checkObservation}`)).toEqual([
		"pages/Note.vue:2 template output that is not escaped",
		"src/Note.svelte:2 template output that is not escaped",
		"server/api/orders.ts:3 $fetch",
	])
})

test("repeated markup alone neither duplicates code nor lengthens the script", async () => {
	const markup = `<template>${"<aside>Repeated text</aside>\n".repeat(450)}</template>`
	const leads = await listTestQualityLeads(
		new Map([
			["pages/Orders.vue", markup],
			["pages/Carts.vue", markup],
		]),
	)
	expect(leads.filter((lead) => /matchingTokenSequence|fileStructure/.test(lead))).toEqual([])
})

test("only the component Performance prompt explains the two new findings", async () => {
	const standardPrompt = await buildInspectionFindingsPrompt(null)
	const componentPrompt = await buildInspectionFindingsPrompt(null, "performance", true)
	// Keep each type and its instructions together.
	for (const findingType of ["deepWatchOnGrowingData", "sequentialPageRequests"]) {
		expect(standardPrompt.prompt).not.toContain(findingType)
		expect(componentPrompt.prompt).toContain(findingType)
	}
	expect(standardPrompt.prompt).not.toContain("{{componentFindingsBlock}}")
})

test("every kind excludes framework output and follows its component test policy", () => {
	const code = [
		"src/Row.vue",
		"card.svelte",
		"filters.svelte.ts",
		"vite.config.ts",
		"components.d.ts",
		"auto-imports.d.ts",
		"jsconfig.json",
	]
	const tests = ["Row.spec.vue", "Row.story.svelte", "Row.stories.ts", "state.test.svelte.ts", "tests/Line.svelte"]
	const output = [".nuxt/types.d.ts", "packages/web/.output/main.js", "site/.svelte-kit/router.ts"]
	const treeEntries = [...code, ...tests, ...output].map((path) => ({ path, size: 100 }))
	for (const inspectionKind of inspectionKinds) {
		const selected = toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind }).files.map(
			(file) => file.path,
		)
		expect(selected.sort()).toEqual(
			[...code, ...(inspectionKind === "security" || inspectionKind === "quality" ? tests : [])].sort(),
		)
	}
})

test("a change reaches script and tag callers through both maps and the package index", () => {
	const map = readTestMap(
		new Map([
			["src/main.ts", "import Page from './Page.vue'; mount(Page)"],
			[
				"src/Page.vue",
				'<script setup>import {OrderRow, price} from "./ui"</script>\n<template><OrderRow :cost="price()"/>{{price()}}</template>',
			],
			["src/ui.ts", 'export {default as OrderRow} from "./OrderRow.svelte"; export {price} from "./money"'],
			["src/OrderRow.svelte", "<p>row</p>"],
			["src/money.ts", "export function price(){ return 12 }"],
		]),
	)
	// Compare the callers when a file disappears with the callers when it first appears.
	const storedMap = toStoredInspectionMap(map)
	const emptyMap: typeof storedMap = { ...storedMap, files: [] }
	expect(JSON.stringify(storedMap)).not.toContain(":cost")
	for (const [previousMap, currentMap] of [
		[storedMap, map],
		[storedMap, emptyMap],
		[emptyMap, map],
	] as const) {
		const callers = (path: string): string[] => [
			...toInspectionReadNeighbors({ previousMap, currentMap, seedPaths: [path] }),
		]
		expect(callers("src/Page.vue")).toContain("src/main.ts")
		expect(callers("src/money.ts")).toContain("src/Page.vue")
		expect(callers("src/OrderRow.svelte")).toContain("src/Page.vue")
	}
})

test("a split between the page, its repeated row and an implicit helper retains the same evidence", async () => {
	const files = new Map([
		["package.json", '{"dependencies":{"nuxt":"4"}}'],
		["pages/index.vue", '<template><ItemRow v-for="row in rows" /></template>'],
		["components/ItemRow.vue", "<script setup>useItem()</script>"],
		["composables/index.ts", "export * from './nested/useItem'"],
		["composables/nested/useItem.ts", "export function useItem(){return fetch('/item')}"],
	])
	const fullRead = readTestSource(files)
	const outputBudget = { remainingBytes: 12000 }
	const splitRead = await readAvailableSource(
		{ files: new Map(files), inspectionKind: "performance", metrics: {} },
		(options) => {
			// Limit the batch itself to one file so every operation crosses a boundary.
			if (options.files.size > 1) {
				throw Error("split")
			}
			return readSourceBatch({ ...options, outputBudget })
		},
	)
	expect(fullRead.candidates.some((candidate) => candidate.checkName === "loopQuery")).toBe(true)
	// Leave room for another batch even though the same context appeared in every response.
	expect(outputBudget.remainingBytes).toBeGreaterThan(7000)
	expect(splitRead.map).toEqual(fullRead.map)
	expect(splitRead.candidates).toEqual(fullRead.candidates)
	expect(splitRead.unreadPaths).toEqual([])
}, 20000)

test("a renamed Nuxt composable and a row keep callers from the older map", () => {
	const currentMap = readTestMap(new Map([["pages/orders.vue", "<template>none</template>"]]))
	const previousMap = toStoredInspectionMap(
		readTestMap(
			new Map([
				["nuxt.config.ts", "export default defineNuxtConfig({})"],
				["components/OrderRow.vue", "<template>row</template>"],
				["composables/useOrders.ts", "export function useOrders(){return []}"],
				["pages/orders.vue", '<template><OrderRow v-for="order in useOrders()"/></template>'],
			]),
		),
	)
	for (const path of ["components/OrderRow.vue", "composables/useOrders.ts"]) {
		expect([...toInspectionReadNeighbors({ currentMap, previousMap, seedPaths: [path] })]).toContain("pages/orders.vue")
	}
})

test("ordinary component operations enter their subjects without a candidate", () => {
	const sources: [InspectionSubject, string][] = [
		["databaseQueries", "db.query(input)"],
		["aiCalls", "client.messages.create(input)"],
		["capacityAndDeploys", "new Worker(queue)"],
		["concurrencyAndJobs", "Promise.all(items)"],
		["frontendRenderingAndBundle", "watch(rows,refresh)"],
		["injection", "<div v-html='input'/>"],
		["cryptography", "crypto.randomUUID()"],
		["configuration", "const cookie = config.settings"],
		["secrets", "const token = process.env.API_KEY"],
	]
	for (const [subject, code] of sources) {
		const files = new Map([
			["Order.vue", `<script setup>${code}</script>`],
			["List.svelte", `<script>${code}</script>`],
			["src/other.ts", "export const other = 1"],
		])
		// Check the scope even without a static lead.
		const paths = inspectionSubjectPaths({ subject, files, map: readTestMap(files), candidates: [] })
		expect([...paths]).toContain("Order.vue")
		expect([...paths]).toContain("List.svelte")
	}
})

test("a shared session below the directory threshold still sees the component rules", async () => {
	const buildSystemPrompt = async (path: string): Promise<string> => {
		const prompts = await buildInspectionFindingPassPrompts({
			inspectionKind: "performance",
			snapshotFiles: new Map(),
			modelFiles: new Map([[path, ""]]),
			context: { pages: [], releases: [], costDollars: 0 },
			modulePaths: null,
			pass: toFreshInspectionFindingPass(1),
		})
		// Check the actual shared prefix sent to the finder.
		return prompts.system.map((block) => block.text).join("")
	}
	expect(await buildSystemPrompt("Page.vue")).toContain("deepWatchOnGrowingData")
	expect(await buildSystemPrompt("Page.svelte")).toContain("sequentialPageRequests")
	expect(await buildSystemPrompt("Page.ts")).not.toContain("sequentialPageRequests")
})

test("a component named after its file remains available for recheck", () => {
	const filePath = "components/OrderRow.vue"
	const code = "<script setup>onMounted(()=>fetch('/order'))</script>"
	const snapshotFiles = new Map([
		[filePath, code],
		["pages/index.vue", "<template><OrderRow/></template>"],
	])
	const mapFilesByPath = new Map(readTestMap(snapshotFiles).files.map((file) => [file.path, file]))
	const inspectionFinding = toStoredInspectionFinding("row", { filePath, symbolName: "OrderRow" })
	expect(
		verifyStoredEvidence(inspectionFinding, code, new Set(snapshotFiles.keys()), { snapshotFiles, mapFilesByPath }),
	).toBeUndefined()
})

test("a component outside a partial symbol map still enables verification of a loader", () => {
	// Keep the loader mapped and simulate an unread component beside it.
	const filePath = "src/routes/+page.ts"
	const snapshotFiles = new Map([
		[filePath, "export async function load() {\n await fetch('/stock')\n return await fetch('/prices')\n}"],
	])
	const mapFilesByPath = new Map(readTestMap(snapshotFiles).files.map((file) => [file.path, file]))
	// Cite the second independent read in the loader.
	const report = {
		...REPORT,
		filePath,
		symbolName: "load",
		startLine: 1,
		endLine: 4,
		focusLine: 3,
		// Select the component-only finding type.
		subject: "frontendRenderingAndBundle",
		findingType: "sequentialPageRequests",
		mechanism: "The two independent GETs run in sequence.",
		fix: "Read prices and stock together.",
	}
	// Keep the component vocabulary out of feedback until the snapshot includes a component.
	const verificationInput = { inspectionKind: "performance", report, snapshotFiles, mapFilesByPath } as const
	expect(verifyInspectionFinding(verificationInput).status).toBe("refused")
	snapshotFiles.set("src/routes/+page.svelte", "<p>{data.stock}</p>")
	expect(verifyInspectionFinding(verificationInput).status).toBe("verified")
})

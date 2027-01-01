// the leads that a small Code Quality Inspection asks again after one guide changed. each test runs the whole lead pass
// twice, and the second run starts with the decisions of the first
import { afterEach, expect, mock, test } from "bun:test"
import { readInspectionSource } from "./inspectionSourceReader"
import { type LeadRun, runLeadPass } from "./leadPassTestFixtures"
import { restoreReaderTestSettings, useFixtureBinary } from "./sourceReadTestFixtures"

// two packages that import a third one, and a guide that forbids it for the first package. the judge sees the first 33
// lines of the guide
const ORDER_PATH = "packages/orders/index.ts"
const USER_PATH = "packages/users/index.ts"
const BILLING_PATH = "packages/billing/index.ts"
const GUIDE_LINES = [
	"- `packages/orders` must not import `packages/billing`.",
	...Array.from({ length: 99 }, (_, line) => `Rule ${line}: name the noun.`),
]
const PACKAGE_FILES = new Map([
	[ORDER_PATH, 'import { charge } from "../billing"\nexport const order = () => charge()\n'],
	[USER_PATH, 'import { charge } from "../billing"\nexport const user = () => charge()\n'],
	[BILLING_PATH, "export const charge = () => 1\n"],
])

afterEach(() => {
	mock.restore()
	restoreReaderTestSettings()
})

// run the lead pass over the packages with one version of the guide. a run after the first one is a small read of it
async function runGuidePass(guideLines: string[], earlierRun?: LeadRun): Promise<LeadRun> {
	useFixtureBinary()
	const files = new Map([...PACKAGE_FILES, ["AGENTS.md", guideLines.join("\n")]])
	const sourceRead = await readInspectionSource({ files, inspectionKind: "quality", metrics: {} })

	// link both packages to the third one. the tests' source reader links no files
	for (const mapFile of sourceRead.map.files) {
		if ([ORDER_PATH, USER_PATH].includes(mapFile.path)) {
			mapFile.references = [BILLING_PATH]
		}
	}

	return runLeadPass({
		inspectionKind: "quality",
		sourceRead,
		files,
		earlierRun,
		selectedPaths: earlierRun && ["AGENTS.md"],
	})
}

test("a changed guide asks again only the leads whose judge was shown the changed lines", async () => {
	const firstRun = await runGuidePass(GUIDE_LINES)
	expect(firstRun.judgedLeads).toEqual([`${ORDER_PATH} crossedModuleBoundary`])

	// change the last line, then the second one
	const lastLineRun = await runGuidePass(GUIDE_LINES.with(-1, "Name the verb."), firstRun)
	expect(lastLineRun.judgedLeads).toEqual([])
	expect(lastLineRun.prior.leadDecisions).toEqual(firstRun.prior.leadDecisions)
	expect((await runGuidePass(GUIDE_LINES.with(1, "Name the verb."), firstRun)).judgedLeads).toEqual([
		`${ORDER_PATH} crossedModuleBoundary`,
	])
})

test("a new rule after the shown lines of a guide still finds its lead in an unchanged file", async () => {
	const firstRun = await runGuidePass(GUIDE_LINES)
	const newRule = "- `packages/users` must not import `packages/billing`."
	expect((await runGuidePass(GUIDE_LINES.with(50, newRule), firstRun)).judgedLeads).toEqual([
		`${USER_PATH} crossedModuleBoundary`,
	])
})

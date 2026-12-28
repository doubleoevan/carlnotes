import { readdirSync } from "node:fs"
import { join } from "node:path"
import { eligibleResult, type Fingerprints } from "./evalFingerprint"

// the folder that holds each eval's latest pass count and the badge file that the README shows. the folder is committed
const RESULTS_DIRECTORY = join(import.meta.dir, "results")
const BADGE_FILE_NAME = "badge.json"

// one eval's saved pass count, with the commit and the models that the eval measured
type SavedEvalResult = Partial<Fingerprints> & {
	repeatCount?: number
	complete?: boolean
	errorCount?: number
	heldDollars?: number
	firstDraftPassed?: number
	original?: { passed: number; total: number }
	added?: { passed: number; total: number }
	name: string
	// a run is one case run once
	passedRunCount: number
	runCount: number
	ranOn: string
	commit: string
	hasUncommittedChanges: boolean
	writerModelIds: string[]
	graderModelId: string
	// what a ranking eval reports beside its pass count
	attachmentScoreWeight?: number
	minimumSuggestedRelevance?: number
	minimumFiledRelevance?: number
	formulaReports?: unknown[]
	minimumRelevanceLines?: string[]
	// what an inspection eval reports beside its pass count, with each inspection kind's own result
	costDollars?: number
	isBarMet?: boolean
	suites?: unknown[]
	fixtureReports?: unknown[]
	inspectionRead?: unknown
}

/**
 * Saves one eval's result, then rebuilds the badge from every eval's saved result.
 */
export async function saveEvalResult(savedEvalResult: SavedEvalResult): Promise<void> {
	await Bun.write(
		join(RESULTS_DIRECTORY, `${savedEvalResult.name}.json`),
		`${JSON.stringify(savedEvalResult, null, "\t")}\n`,
	)

	// Keep diagnostic and comparison arms outside the badge's count.
	if (savedEvalResult.name.includes("/")) {
		return
	}
	// add up the runs of every eval that has a saved result
	const resultFileNames = readdirSync(RESULTS_DIRECTORY).filter(
		(fileName) => fileName.endsWith(".json") && fileName !== BADGE_FILE_NAME,
	)
	const reports = await Promise.all(
		resultFileNames.map((fileName) => Bun.file(join(RESULTS_DIRECTORY, fileName)).json() as Promise<SavedEvalResult>),
	)
	const savedEvalResults = reports.filter((report, index) => eligibleResult(resultFileNames[index] ?? "", report))
	const passedRunCount = savedEvalResults.reduce((sum, savedResult) => sum + savedResult.passedRunCount, 0)
	const runCount = savedEvalResults.reduce((sum, savedResult) => sum + savedResult.runCount, 0)

	// write the badge in the shields.io endpoint format
	const passRate = runCount > 0 ? passedRunCount / runCount : 0
	const badgeColor = toBadgeColor(passRate)
	const badge = {
		schemaVersion: 1,
		label: "evals",
		message: `${passedRunCount}/${runCount} passing`,
		color: badgeColor,
	}
	await Bun.write(join(RESULTS_DIRECTORY, BADGE_FILE_NAME), `${JSON.stringify(badge, null, "\t")}\n`)
}

/**
 * Reads the short commit that the eval measured, and whether the working tree had changes beyond the commit.
 */
export function readGitState(): { commit: string; hasUncommittedChanges: boolean } {
	const commit = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"]).stdout.toString().trim()
	const gitStatusText = Bun.spawnSync(["git", "status", "--porcelain"]).stdout.toString().trim()
	return { commit, hasUncommittedChanges: gitStatusText !== "" }
}

// pick the badge's color for a pass rate. green if every run passed, yellow from 80 percent, and red below 80 percent
function toBadgeColor(passRate: number): string {
	if (passRate === 1) {
		return "brightgreen"
	}
	return passRate >= 0.8 ? "yellow" : "red"
}

import { existsSync, readFileSync, statSync } from "node:fs"
import {
	compareInputs,
	eligibleResult,
	type Fingerprints,
	fingerprints,
	manualWriterFiles,
	previousCoverage,
	selectSuites,
} from "./evalFingerprint"
import { privatePath, requireDisposableDatabase } from "./evalPrivate"
import { shipLimitDollars } from "./evalSpend"
import { readEvalSpendRecord } from "./inspection-findings/inspectionEvalSpend"
import { calibration, isolatedSuites, manualSuites, promptCoverage, promptfooSuites, suiteGate } from "./promptCoverage"

type Counts = { passed: number; total: number }
type Report = Partial<Fingerprints> & {
	name: string
	runCount: number
	passedRunCount: number
	errorCount?: number
	repeatCount?: number
	writerModelIds: string[]
	graderModelId: string
	complete?: boolean
	costDollars?: number
	original?: Counts
	added?: Counts
}
const estimates: Record<string, number> = {
	"grader-calibration": 1,
	"suggested-replies": 0.2,
	"topic-chat-tools": 1.7,
	"new-topic-chat": 0.95,
	"podcast-episode-script": 7,
	"inspection-field-notes": 4,
	"topic-post-discussion": 3,
	"attachment-summaries": 1.5,
	"source-suggestions": 2,
}
// prioritize irreversible actions, privacy and safety before lower-risk copy
const priority = [
	calibration,
	"text-moderation",
	"personal-sources-scoring",
	"personal-sources-context",
	"topic-memory-search",
	"topic-chat-tools",
	"new-topic-chat",
	"suggested-replies",
	"inspection-field-notes",
	...promptfooSuites,
]

export function verdict(
	name: string,
	report?: Report,
): ReturnType<typeof compareInputs> | "not run" | "incomplete" | "missed gate" {
	// distinguish a missing result from a test that stopped or lost a repeat
	if (!report || report.name !== name) {
		return "not run"
	}
	// count a failed request separately from a rejected answer
	if (
		report.complete === false ||
		(report.repeatCount !== undefined && report.repeatCount !== 3) ||
		(report.errorCount ?? 0) > 0
	) {
		return "incomplete"
	}
	// require a canonical complete three-repeat run
	if (
		!eligibleResult(`${name}.json`, report) ||
		report.complete !== true ||
		report.repeatCount !== 3 ||
		// validate aliases before looking up model settings
		!Array.isArray(report.writerModelIds) ||
		typeof report.graderModelId !== "string"
	) {
		// reject files without the details needed to verify the test
		return "unverified"
	}
	// distinguish stale code from a change to the shared runner
	const state = compareInputs(report, fingerprints(name, report.writerModelIds, report.graderModelId))
	if (state !== "current" && state !== "earlier test runner") {
		return state
	}
	// a new passing fixture must never conceal a regression in the original group
	const bar = suiteGate(name) ?? 0
	const { original, added } = report
	// reject incomplete group totals
	if (
		!validCounts(original) ||
		original.total === 0 ||
		!validCounts(added) ||
		// reconcile the two groups against the reported totals
		original.total + added.total !== report.runCount ||
		original.passed + added.passed !== report.passedRunCount
	) {
		return "incomplete"
	}
	// enforce the gate independently on original and added cases
	if ([original, added].some((group) => group.total > 0 && group.passed / group.total < bar)) {
		return "missed gate"
	}
	return state
}

function validCounts(group?: Counts): group is Counts {
	return (
		!!group &&
		Number.isSafeInteger(group.total) &&
		Number.isSafeInteger(group.passed) &&
		// keep passed counts inside each group
		group.passed >= 0 &&
		group.passed <= group.total &&
		group.total % 3 === 0
	)
}

function read(name: string): Report | undefined {
	const path = `evals/results/${name}.json`
	if (!existsSync(path)) {
		return
	}
	// discard invalid JSON instead of trusting an interrupted write
	try {
		return JSON.parse(readFileSync(path, "utf8"))
	} catch {
		return undefined
	}
}

function changedPaths(): { paths: string[]; previous: typeof promptCoverage } {
	// include staged, dirty and newly created files and both sides of a rename
	const git = (...args: string[]): string => {
		const run = Bun.spawnSync(["git", ...args])
		if (!run.success) {
			throw Error("Could not establish the eval diff")
		}
		return run.stdout.toString().trim()
	}
	const base = git(
		"merge-base",
		"HEAD",
		Bun.spawnSync(["git", "rev-parse", "--verify", "origin/main"]).success ? "origin/main" : "main",
	)
	const paths = [
		git("diff", "--no-renames", "--name-only", "-z", base),
		git("ls-files", "--others", "--exclude-standard", "-z"),
	]
		.flatMap((s) => s.split("\0"))
		.filter(Boolean)
	// Resolve the old owners only for a changed registry.
	const previous = paths.includes("evals/promptCoverage.ts")
		? previousCoverage(git("show", `${base}:evals/promptCoverage.ts`))
		: promptCoverage
	return { paths, previous }
}

function reportManual(paths: string[]): void {
	// route portfolio measurements and Inspection release evidence without invoking them
	for (const name of manualSuites) {
		const writers = manualWriterFiles(name)
		if (
			paths.some((path) => {
				if (writers.includes(path) || path.startsWith(`evals/${name}/`)) {
					return true
				}
				// recognize a manual suite by the prompt it covers
				const owners = promptCoverage[path.match(/^packages\/models\/prompts\/(.+)\.md$/)?.[1] ?? ""]
				return Array.isArray(owners) && owners.includes(name)
			})
		) {
			console.log(name, "manual gate, verify separately")
		}
	}
}

function planRow(name: string): {
	report: Report | undefined
	name: string
	state: ReturnType<typeof verdict>
	dollars: number
	reuse: boolean
} {
	const report = read(name)
	const state = verdict(name, report)
	const reuse = state === "current" || (state === "earlier test runner" && name !== calibration)
	const prior = report?.costDollars
	const estimate = prior && report.repeatCount === 3 && report.complete ? prior * 1.25 : (estimates[name] ?? 1)
	return { report, name, state, dollars: reuse ? 0 : Math.ceil(estimate * 100) / 100, reuse }
}
// exclude suites without a temporary test database from billable work
function isolated(name: string): boolean {
	if (!isolatedSuites.includes(name)) {
		return true
	}
	// validate both connection settings before fixture setup
	try {
		requireDisposableDatabase()
		return true
	} catch {
		return false
	}
}

// stop if a process died before replacing the previous report
export function shouldStopAfterRun(
	name: string,
	exit: number,
	state: ReturnType<typeof verdict>,
	wroteReport: boolean,
): boolean {
	if (!wroteReport) {
		return true
	}
	// allow a completed miss outside calibration, but never an interrupted measurement
	if (exit === 0) {
		return state !== "current"
	}
	return exit !== 1 || state !== "missed gate" || name === calibration
}

async function measure(name: string, budget: string): Promise<boolean> {
	const manifest = await Bun.file("package.json").json()
	// load the same spending record before writer, judge and fixture setup
	const entry = manifest.scripts[`eval:${name}`].split(" ").at(-1)
	if (!/^evals\/[a-z-]+\/\w+Eval\.ts$/.test(entry)) {
		throw Error("Invalid suite entry")
	}
	// distinguish the previous measurement from one written by this command
	const savedAt = (): bigint | undefined =>
		statSync(`evals/results/${name}.json`, { bigint: true, throwIfNoEntry: false })?.mtimeNs
	const previous = savedAt()
	const job = Bun.spawn(["bun", "--preload", "./evals/evalMeter.ts", entry, "--repeat", "3"], {
		env: {
			...Bun.env,
			EVAL_SUITE: name,
			EVAL_BUDGET_NAME: budget,
		},
		stdout: "inherit",
		stderr: "inherit",
	})
	// never read an old file as the outcome of a failed command
	const exit = await job.exited
	const updated = savedAt()
	const wroteReport = updated !== undefined && updated !== previous
	const state = wroteReport ? verdict(name, read(name)) : "incomplete"
	const stop = shouldStopAfterRun(name, exit, state, wroteReport)
	if (exit !== 0 || state !== "current") {
		// keep any failure visible even if later suites can still run
		console.log(
			name,
			wroteReport ? `Check the result in logs/eval-${name}.json` : "Incomplete — no new result was saved.",
		)
		process.exitCode = 1
	}
	return stop
}

function budgetName(): string {
	return (
		Bun.env.EVAL_BUDGET_NAME ??
		`ship-${Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"]).stdout.toString().trim()}`
	)
}

async function status(): Promise<void> {
	const { paths, previous } = changedPaths()
	reportManual(paths)
	const run = Bun.argv.includes("--run")
	const targets = Bun.argv.includes("--all") ? promptfooSuites : selectSuites(paths, previous)
	const selected = [...new Set(priority)].filter((s) => targets.includes(s))
	// subtract existing charges and unresolved attempts before planning reruns
	const limit = shipLimitDollars()
	const budget = budgetName()
	const spendingRecord = privatePath(`${budget}.sqlite`)
	const availableDollars = (): number => {
		const spent = existsSync(spendingRecord) ? readEvalSpendRecord(spendingRecord).microdollars / 1e6 : 0
		return Math.max(0, limit - spent)
	}
	let remaining = availableDollars()
	// print the full estimate before dispatching any job
	const plan = selected.map(planRow)
	console.log(
		"Estimated $" +
			plan.reduce((sum, row) => sum + row.dollars, 0).toFixed(2) +
			" before calls. Limit $" +
			limit.toFixed(2) +
			" with $" +
			remaining.toFixed(2) +
			" left after charges and money reserved for calls with unknown costs",
	)
	let stop = ""
	for (const { report, name, state, dollars, reuse } of plan) {
		const previous = resultLabel(state, report)
		// print a reused result without suggesting a new charge
		const estimate = `Estimate $${dollars.toFixed(2)}.`
		if (reuse) {
			console.log(name, previous)
			continue
		}
		// give each skipped test one reason, separate from the previous result
		if (!isolated(name)) {
			console.log(name, "Not run — temporary test database unavailable.", previous, estimate)
			process.exitCode = 1
			continue
		}
		// stop at the first estimate that exhausts the allowance
		if (dollars >= remaining) {
			stop ||= "insufficient budget"
		}
		if (!run || stop) {
			// show the remaining unrun names even after the cutoff
			console.log(name, `Not run — ${stop || "estimate only"}.`, previous, estimate)
			remaining -= dollars
			process.exitCode = 1
			continue
		}
		// stop on unreliable calibration or an incomplete measurement
		console.log(name, previous, estimate)
		const stopped = await measure(name, budget)
		// refresh the actual charges and reservations even after a failed command
		remaining = availableDollars()
		if (stopped) {
			stop = "an earlier test was incomplete or calibration failed"
		}
	}
}
// run only when invoked as a command
if (import.meta.main) {
	await status()
}

// describe the saved result without confusing it with the next run
export function resultLabel(state: ReturnType<typeof verdict>, report?: Report): string {
	if (!report || state === "not run") {
		return "No saved result."
	}
	// count provider errors separately from answers that failed the checks
	const passed = `${report.passedRunCount} of ${report.runCount} passed`
	const errors = report.errorCount ? `, ${report.errorCount} ${report.errorCount === 1 ? "call" : "calls"} failed` : ""
	switch (state) {
		case "incomplete":
			return `Incomplete — ${passed}${errors}.`
		case "unverified":
			return "Cannot verify what the earlier test covered."
		// explain why previously measured answers cannot be reused
		case "writer changed":
			return "Outdated — the code or prompts that write the answer changed."
		case "grading changed":
			return "Outdated — the grading rules or test cases changed."
		case "missed gate":
			return `Below target — ${passed}. Check original and added cases separately.`
		// label reusable measurements with the runner they used
		case "earlier test runner":
			return `Measured with an earlier test runner — ${passed}.`
		case "current":
			return `Current — ${passed}.`
	}
}

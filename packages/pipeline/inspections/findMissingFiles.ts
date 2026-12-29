import type { InspectionSubject } from "@carlnotes/contracts/inspectionKinds"
import { type InspectionFindingPassCheckpoint, toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { runInspectionFindingPass } from "./inspectionFinder"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import { usageCounters } from "./inspectionSubjectUsage"

/** Ask the ordinary finder to cover just the files without notes, with normal subject permissions. */
export async function findMissingFiles(
	options: InspectionFinderOptions,
	missing: Set<string>,
	scopes: Map<InspectionSubject, string[]>,
): Promise<void> {
	const { pass } = options
	if (!missing.size || pass.ending) {
		return
	}
	// Freeze required files independently from the evidence allowed in each session.
	const required = Object.fromEntries(
		[...scopes].map(([subject, paths]) => [subject, paths.filter((path) => missing.has(path))]),
	)
	const child = pass.fileFinder ?? {
		...toFreshInspectionFindingPass(pass.budgetDollars),
		subjectIndex: 0,
		subjectStartSpentDollars: pass.spentDollars,
		passDeadlineAt: pass.passDeadlineAt,
		scopePathsBySubject: required,
	}
	// Reuse the global receipt cursor and keep large payloads in their usual checkpoint fields.
	child.step = pass.step
	child.spentDollars = pass.spentDollars
	child.budgetDollars = pass.budgetDollars
	child.messages = pass.messages
	child.findings = pass.findings
	child.decisions = pass.decisions
	// Carry token counters over to the file session.
	for (const key of usageCounters) {
		child.usage[key] = pass.usage[key]
	}

	// Commit both cursors and their charge together, including on the final tool turn.
	async function save(next: InspectionFindingPassCheckpoint, dollars: number): Promise<void> {
		pass.fileFinder = { ...next, messages: [], findings: [], decisions: undefined }
		pass.step = next.step
		pass.spentDollars = next.spentDollars
		pass.messages = next.messages
		pass.findings = next.findings
		pass.decisions = next.decisions
		// Count finder turns once in the combined analysis price.
		for (const key of usageCounters) {
			pass.usage[key] = next.usage[key]
		}
		pass.usage.analysisMicros = (pass.usage.analysisMicros ?? 0) + Math.round(dollars * 1e6)
		await options.savePass(pass, dollars)
	}
	// Resume at the saved finder step and never pay again for a finished subject.
	const result = child.ending
		? child
		: await runInspectionFindingPass({
				...options,
				pass: child,
				readMode: "full",
				scopedReads: true,
				fallbackScopes: scopes,
				savePass: save,
			})
	// Give credit only after the ordinary finder has satisfied its coverage checks.
	if (
		result.ending?.status === "finished" &&
		!result.unfinishedSubjects?.length &&
		!result.isStaticAnalysisIncomplete
	) {
		// Credit only the files actually required from the finder.
		pass.coveredPaths = [...new Set([...(pass.coveredPaths ?? []), ...Object.values(required).flat()])]
	} else {
		pass.ending = result.ending ?? { status: "partial", riskPlaces: [] }
	}
	// Release the child cursor once the parent has its disposition.
	pass.completedRisks = [...(pass.completedRisks ?? []), ...(result.ending?.riskPlaces ?? [])]
	pass.messages = []
	pass.fileFinder = undefined
}

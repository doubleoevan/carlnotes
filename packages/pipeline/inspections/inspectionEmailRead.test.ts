// the coverage lines of the report email: each missed check, after the partial label of a read that did not finish
import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool, toNamedRow } from "@carlnotes/db/connectionPoolStub"
import { loadEmailInspection } from "./inspectionEmailRead"

afterEach(restoreConnectionPool)

// the coverage lines of the email for a published report with these gap counts and unfinished areas
async function loadCoverageLines(
	recoveryMetrics: Record<string, number>,
	ungradedSubjects: { subject: string; reason: "incomplete" }[] = [],
): Promise<string[] | undefined> {
	const storedInspection = {
		status: "succeeded",
		commit_sha: "abc1234",
		email_state: "report",
		recovery_metrics: recoveryMetrics,
		report_card: { score: 60.61, isPartial: true, coverageLabel: "Partial: 6 of 7 areas", ungradedSubjects },
	}
	stubConnectionPool(({ text }) => [toNamedRow(text, storedInspection)])
	return (await loadEmailInspection("inspection-1"))?.coverage
}

test("the report email names the missed checks and says partial only if the read did not finish", async () => {
	const missedChecks = ["Some issues weren't double-checked", "Fix guidance incomplete"]
	const recoveryMetrics = { partial_recheck: 1, partial_guidance: 1 }
	expect(await loadCoverageLines(recoveryMetrics)).toEqual(missedChecks)

	// keep the label beside an unfinished area and beside any other gap
	const ungradedSubjects = [{ subject: "hotPathIo", reason: "incomplete" as const }]
	expect(await loadCoverageLines(recoveryMetrics, ungradedSubjects)).toEqual(["Partial: 6 of 7 areas", ...missedChecks])
	expect(await loadCoverageLines({ partial_static: 1 })).toEqual([
		"Partial: 6 of 7 areas",
		"Static checks did not finish",
	])
})

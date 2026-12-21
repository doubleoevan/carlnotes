import { expect, test } from "bun:test"
import { performanceControlSubjects } from "@carlnotes/contracts/inspections"
import { toInspectionApplicableSubjects } from "./inspectionApplicableSubjects"
import { inspectionSubjectPaths } from "./inspectionScopes"
import { toDegradedSourceRead } from "./inspectionSourceRead"

test("a degraded Performance read keeps every control subject and finds the empty subjects by path", () => {
	// a repository whose map has no queries, jobs, calls or candidates
	const snapshotFiles = new Map([
		["api/orders.ts", "export function listOrders() {\n\treturn db.select()\n}\n"],
		["infra/deploy.yaml", "replicas: 2\n"],
	])
	const sourceRead = toDegradedSourceRead(snapshotFiles, new Error("Source reader cannot run"))
	const applicableSubjects = toInspectionApplicableSubjects({
		inspectionKind: "performance",
		snapshotFiles,
		sourceRead,
	})

	// no control subject is ruled out. the degraded map alone would leave AI calls with no file
	expect(applicableSubjects.subjectsWithInspectionFindingCandidates).toEqual([...performanceControlSubjects])
	expect(inspectionSubjectPaths({ subject: "aiCalls", files: snapshotFiles, map: sourceRead.map }).size).toBe(0)

	// every subject matches a file of the selection by path, so none is empty
	expect(applicableSubjects.emptySubjects).toEqual([])
})

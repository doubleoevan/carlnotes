import { expect, test } from "bun:test"
import { performanceControlSubjects } from "@carlnotes/contracts/inspections"
import { toInspectionApplicableSubjects } from "./inspectionApplicableSubjects"
import { inspectionSubjectPaths } from "./inspectionScopes"
import { toDegradedSourceRead } from "./inspectionSourceRead"
import { readTestSource } from "./sourceReadTestFixtures"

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

test("a subject with a static candidate is never empty", () => {
	// only the source reader follows the renamed library to a model provider. no word of the file names one
	const snapshotFiles = new Map([
		["Cargo.toml", '[package]\nname = "replies"\nedition = "2021"\n[dependencies]\nasync-openai = "0.28"\n'],
		[
			"src/lib.rs",
			"use async_openai as provider;\npub async fn reply(client: &provider::Client, request: Request) {\n    client.chat().create(request).await;\n}\n",
		],
	])
	const sourceRead = readTestSource(snapshotFiles)
	expect(sourceRead.candidates.map(({ subject, line }) => ({ subject, line }))).toEqual([
		{ subject: "aiCalls", line: 3 },
	])
	expect(inspectionSubjectPaths({ subject: "aiCalls", files: snapshotFiles, map: sourceRead.map }).size).toBe(0)

	// the candidate alone keeps its subject. a subject with neither stays empty
	const { emptySubjects } = toInspectionApplicableSubjects({ inspectionKind: "performance", snapshotFiles, sourceRead })
	expect(emptySubjects).not.toContain("aiCalls")
	expect(emptySubjects).toContain("databaseQueries")
})

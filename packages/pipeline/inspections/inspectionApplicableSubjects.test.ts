import { expect, test } from "bun:test"
import { performanceControlSubjects } from "@carlnotes/contracts/inspections"
import { toInspectionApplicableSubjects } from "./inspectionApplicableSubjects"
import { toInspectionReportCard } from "./inspectionReportCard"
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

// list the Performance subjects that a repository gets no grade for, with the reason of each one
function toUngradedSubjects(
	snapshotFiles: Map<string, string>,
): ReturnType<typeof toInspectionReportCard>["ungradedSubjects"] {
	const { emptySubjects } = toInspectionApplicableSubjects({
		inspectionKind: "performance",
		snapshotFiles,
		sourceRead: readTestSource(snapshotFiles),
	})
	return toInspectionReportCard({
		inspectionKind: "performance",
		findings: [],
		inspectedLineCount: 1000,
		fixedCount: 0,
		emptySubjects,
	}).ungradedSubjects
}

// the frontend subject of a repository that draws no screen
const NO_FRONTEND = { subject: "frontendRenderingAndBundle", reason: "noEvidence" } as const

test.each([
	["src/main/java/com/acme/web/Orders.java", "@RestController class Orders {}"],
	["internal/web/orders.go", 'package web\n\nimport "net/http"\n'],
	["src/web/orders.rs", "use axum::Json;\npub async fn list() {}\n"],
	["app/client/models.py", 'from sqlalchemy.orm import relationship\n\nitems = relationship("Item", lazy="select")\n'],
	["client/src/Web/OrderController.php", "<?php\nnamespace App\\Web;\n\nclass OrderController {}\n"],
	["src/Web/VisitsController.cs", "[ApiController]\npublic class VisitsController : ControllerBase { }\n"],
])("a backend with a folder named web or client gets no frontend grade: %s", (filePath, fileText) => {
	expect(toUngradedSubjects(new Map([[filePath, fileText]]))).toContainEqual(NO_FRONTEND)
})

test("mail templates and an error page give an ASP.NET Core API no frontend grade, and a page does", () => {
	const apiFiles = new Map([
		["src/Clinic/Clinic.csproj", '<Project Sdk="Microsoft.NET.Sdk.Web" />\n'],
		["src/Clinic/VisitsController.cs", "[ApiController]\npublic class VisitsController : ControllerBase { }\n"],
		["src/Clinic/Emails/Reminder.cshtml", "@model Visit\n<p>See you at @Model.Hour</p>\n"],
		["src/Clinic/Pages/Error.cshtml", "@page\n<h1>Something went wrong</h1>\n"],
	])
	expect(toUngradedSubjects(apiFiles)).toContainEqual(NO_FRONTEND)

	// one page of the app is enough for a grade
	const appFiles = new Map([...apiFiles, ["src/Clinic/Pages/Index.cshtml", "@page\n<h1>Visits</h1>\n"]])
	expect(toUngradedSubjects(appFiles)).not.toContainEqual(NO_FRONTEND)
})

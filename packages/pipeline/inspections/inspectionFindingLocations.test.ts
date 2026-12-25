import { describe, expect, test } from "bun:test"
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionDecision } from "./inspectionDecisions"
import { toReportTool } from "./inspectionFindingAnswers"
import { readTestSource, toTestSnapshotEvidence } from "./sourceReadTestFixtures"
import { type VerifiedInspectionFinding, verifyInspectionFinding } from "./verifyInspectionFinding"
import { REPORT, verifyPerformanceReport } from "./verifyInspectionFindingTestFixtures"

test("cite the unique model dispatch and retain the enclosing control as supporting evidence", () => {
	const filePath = "work.ts"
	const snapshotFiles = new Map([
		[
			filePath,
			[
				"async function run(items) {",
				"  for (const item of items) {",
				"    await provider.responses.create({input: item})",
				"  }",
				"  await save()",
				"  await provider.responses.create({input: 'summary'})",
				"}",
			].join("\n"),
		],
	])
	// Use the real syntax map and the reader's modelCall sites.
	const source = readTestSource(snapshotFiles)
	const report = {
		...REPORT,
		filePath,
		symbolName: "run",
		startLine: 1,
		endLine: 5,
		focusLine: 5,
		findingType: "longModelWorkWithoutCheckpoint",
		subject: "aiCalls",
		controlCheckExplanation: "Progress is saved only after all requests finish",
	}
	const verifyCall = (endLine: number, files = snapshotFiles): ReturnType<typeof verifyInspectionFinding> =>
		verifyInspectionFinding({
			inspectionKind: "performance",
			report: { ...report, endLine },
			snapshotFiles: files,
			mapFilesByPath: new Map(source.map.files.map((file) => [file.path, file])),
			sourceCandidates: source.candidates,
		})
	// Keep the actual request first without changing the submitted range.
	expect(verifyCall(5)).toMatchObject({
		status: "verified",
		inspectionFinding: {
			focusLine: 3,
			startLine: 1,
			endLine: 5,
			qualityEvidence: {
				sites: [
					{ path: filePath, line: 3 },
					{ path: filePath, line: 5 },
				],
			},
		},
	})
	// Never choose between two calls or expose the line of a hidden one.
	expect(verifyCall(7)).toMatchObject({ status: "verified", inspectionFinding: { focusLine: 5 } })
	const excerpt = new Map([[filePath, (snapshotFiles.get(filePath) ?? "").replace(/ {4}await provider.*/, "")]])
	expect(verifyCall(5, excerpt)).toMatchObject({ status: "verified", inspectionFinding: { focusLine: 5 } })
})

describe("a finding in Rust", () => {
	const workerText = `use apalis::prelude::*;
pub(crate) async fn archive(storage: Storage) -> Result<(), Error> {
    WorkerBuilder::new("archive").backend(storage).build_fn(store).run().await;
    Ok(())
}
`
	const releasePath = "ci/publish.yml"
	const snapshotFiles = new Map([
		["Cargo.toml", '[package]\nname = "archive"\nedition = "2021"\n[dependencies]\napalis = "0.6"\n'],
		["src/lib.rs", workerText],
		[releasePath, "steps:\n  - run: kubectl rollout restart deployment/archive"],
	])
	const sourceRead = readTestSource(snapshotFiles)
	const workerLocation = { filePath: "src/lib.rs", symbolName: "archive", startLine: 2, endLine: 5, focusLine: 3 }
	const rolloutReportFields = {
		...REPORT,
		subject: "capacityAndDeploys",
		findingType: "deployInterruptsLongWork",
		controlCheckExplanation: "Every release cuts the active job short.",
	}
	const verifyRustReport = (findingReport: object): ReturnType<typeof verifyInspectionFinding> =>
		verifyInspectionFinding({
			inspectionKind: "performance",
			report: { ...rolloutReportFields, ...findingReport },
			snapshotFiles,
			mapFilesByPath: new Map(sourceRead.map.files.map((file) => [file.path, file])),
			sourceCandidates: sourceRead.candidates,
		})

	test("moves a worker's history to the release that restarts it", () => {
		// the source reader knows the worker by its library. no word of the line says what it registers
		const releaseLocation = {
			filePath: releasePath,
			symbolName: MODULE_SYMBOL_NAME,
			startLine: 1,
			endLine: 2,
			focusLine: 2,
		}
		expect(verifyRustReport({ ...releaseLocation, supportingSites: [workerLocation] })).toMatchObject({
			status: "verified",
			inspectionFinding: { rolloutWorkerSites: [{ path: "src/lib.rs", line: 3, symbolName: "archive" }] },
		})
	})

	test("has to focus on the call, not on the declaration of its function", () => {
		expect(verifyRustReport(workerLocation)).toMatchObject({ status: "verified" })
		expect(verifyRustReport({ ...workerLocation, focusLine: 2 })).toMatchObject({
			status: "refused",
			reason: expect.stringContaining("Focus on the actual call"),
		})
	})

	test("cannot cite a clipped module line by the language's own words", () => {
		const moduleReport = { ...workerLocation, symbolName: MODULE_SYMBOL_NAME, startLine: 1, endLine: 6, focusLine: 1 }
		const mechanism = "All jobs use one crate."
		expect(verifyRustReport({ ...moduleReport, mechanism })).toMatchObject({
			status: "refused",
			reason: expect.stringContaining("No matching cited text"),
		})
		expect(verifyRustReport({ ...moduleReport, mechanism: "All jobs run in one apalis worker." }).status).toBe(
			"verified",
		)
	})
})

test("a finding in Kotlin has to focus on the call, not on the declaration of its function", () => {
	// a declaration with a modifier, a receiver and a return type, one over several lines, and a function whose body is
	// on its own line
	const digestLines = [
		"internal suspend fun List<Order>.summarize(chatClient: ChatClient): List<String> {",
		"    return map { order -> chatClient.prompt(order.notes).call().content() }",
		"}",
		"fun summarizeLater(",
		"    order: Order,",
		"): String {",
		"    return chatClient.prompt(order.notes).call().content()",
		"}",
		"fun summarizeOne(order: Order): String = chatClient.prompt(order.notes).call().content()",
	]
	const snapshotFiles = new Map([["Digest.kt", digestLines.join("\n")]])
	const digestReport = {
		...REPORT,
		filePath: "Digest.kt",
		symbolName: "summarize",
		startLine: 1,
		endLine: digestLines.length,
		findingType: "longModelWorkWithoutCheckpoint",
		subject: "aiCalls",
		controlCheckExplanation: "No digest is saved before the last one is ready.",
	}

	// verify the report at one focus line after the other
	const toStatus = (focusLine: number): string =>
		verifyPerformanceReport({ ...digestReport, focusLine }, snapshotFiles).status
	expect([1, 4].map(toStatus)).toEqual(["refused", "refused"])
	expect([2, 7, 9].map(toStatus)).toEqual(["verified", "verified", "verified"])
})

test("a finding in C# has to focus on code, not on a declaration, a directive or a comment", () => {
	// each line of code ends with a mark that the file leaves out
	const markedLines = [
		"using Acme.Orders;",
		"global using static System.Math;",
		"namespace Acme.Digests;",
		"#region Digests",
		"/// <summary>Sends one digest for each order.</summary>",
		"public sealed partial class OrderDigest",
		"{",
		"private readonly Dictionary<int, Order> orders;",
		"public int Size { get; private set; }",
		"public int Rows { get; set; } = 50; // code",
		"public string Title",
		"public async Task<Dictionary<int, string>> SendAsync(int id, CancellationToken token = default)",
		"static Task Load(Order order) {",
		"public IActionResult Show() { // the page of one digest",
		"internal static class Digests /* the shop's */ {",
		'Task Open(string start = "{ // ") {',
		'Task Open(string address = "https://acme.example") { return client.GetAsync(address); } // code',
		'Task Open(string address = "https://acme.example") => client.GetAsync(address); // code',
		"void Close();",
		"public delegate void Sent(Order order);",
		"public record Row(int Id, string Name);",
		"public class DigestQueue : BackgroundService // code",
		"public class DigestWorker(IServiceProvider services) : BackgroundService // code",
		'[QueueTrigger("digests")] string order) // code',
		"public Task Send(Order order) => chat.CompleteChatAsync(order.Notes); // code",
		"await chat.CompleteChatAsync(order.Notes, token); // code",
		"return Task.WhenAll(orders.Select(Send)); // code",
		"services.AddScoped<IDigestStore, DigestStore>(); // code",
		"using var scope = services.CreateScope(); // code",
		"lock (gate) // code",
		"order.Size < limit && IsOpen(order) // code",
		"from order in db.Orders // code",
		"foreach (var order in orders) { // code",
		'Console.WriteLine("one digest"); // code',
		"}",
	]
	const codeMark = / \/\/ code$/
	const snapshotFiles = new Map([["Digest.cs", markedLines.map((line) => line.replace(codeMark, "")).join("\n")]])
	const digestReport = {
		...REPORT,
		filePath: "Digest.cs",
		symbolName: "OrderDigest",
		startLine: 1,
		endLine: markedLines.length,
		findingType: "longModelWorkWithoutCheckpoint",
		subject: "aiCalls",
		controlCheckExplanation: "No digest is saved before the last one is ready.",
	}

	// name the lines that pass by their text
	const codeLines = markedLines.filter(
		(_line, lineIndex) =>
			verifyPerformanceReport({ ...digestReport, focusLine: lineIndex + 1 }, snapshotFiles).status === "verified",
	)
	expect(codeLines).toEqual(markedLines.filter((line) => codeMark.test(line)))
})

test("a C# finding that ends past the last line has to name a word of the code, and a keyword of C# does not count", () => {
	const programText = "foreach (var order in orders) await chat.Send(order);\n"
	const programReport = {
		...REPORT,
		filePath: "Program.cs",
		symbolName: MODULE_SYMBOL_NAME,
		startLine: 1,
		endLine: 4,
		focusLine: 1,
	}
	const verifyMechanism = (mechanism: string): ReturnType<typeof verifyPerformanceReport> =>
		verifyPerformanceReport({ ...programReport, mechanism }, new Map([["Program.cs", programText]]))
	expect(verifyMechanism("All jobs wait in one loop.")).toMatchObject({
		status: "refused",
		reason: expect.stringContaining("No matching cited text"),
	})
	expect(verifyMechanism("All orders wait in one loop.").status).toBe("verified")
})

test("a finding can focus on a call whose result a variable named fn takes", () => {
	// `fn` starts a function in Rust and is an ordinary name in JavaScript
	const storeLines = [
		"export async function run(request) {",
		"\tlet fn",
		"\tfn = await db.query(request)",
		"\treturn fn",
		"}",
	]
	const snapshotFiles = new Map([[REPORT.filePath, storeLines.join("\n")]])
	const loopReport = { ...REPORT, symbolName: "run", startLine: 1, endLine: 5, focusLine: 3 }
	expect(verifyPerformanceReport(loopReport, snapshotFiles)).toMatchObject({ status: "verified" })
})

test("a build file line that decides a package's version is cited even if the line names no package", () => {
	// a property of the pom.xml sets the version. the go.mod line of another module names neither package
	const pomText =
		"<project>\n\t<properties>\n\t\t<jackson.version>2.19.0</jackson.version>\n\t</properties>\n</project>\n"
	const snapshotFiles = new Map([
		["api/pom.xml", pomText],
		["go.mod", "module acme\n\nrequire example.com/other v1.0.0\n"],
	])
	const report = {
		...REPORT,
		filePath: "api/pom.xml",
		symbolName: "com.fasterxml.jackson.core:jackson-databind",
		startLine: 3,
		endLine: 3,
		focusLine: 3,
		findingType: "reviewPackageChange",
		subject: "stackHealth",
	}
	const verifyDeclaration = (findingFields: Record<string, unknown> = {}): string =>
		verifyInspectionFinding({ inspectionKind: "upgrades", report: { ...report, ...findingFields }, snapshotFiles })
			.status
	expect(verifyDeclaration()).toBe("verified")
	expect(verifyDeclaration({ findingType: "replacePackage" })).toBe("verified")

	// an adoption, another ecosystem's manifest and a line outside the file still fail
	expect(verifyDeclaration({ findingType: "adoptPackageFeature" })).toBe("refused")
	expect(verifyDeclaration({ filePath: "go.mod" })).toBe("refused")
	expect(verifyDeclaration({ startLine: 40, endLine: 40, focusLine: 40 })).toBe("refused")
})

describe("a trailing range beyond the pinned file", () => {
	// keep the real symbol and its call inside the proposed range
	const source = "function listOrders() {\r\n  return db.query()\r\n}\r\n"
	const snapshotFiles = new Map([[REPORT.filePath, source]])
	const report = { ...REPORT, symbolName: "listOrders", startLine: 1, focusLine: 2, endLine: 4 }
	test("save a correction with its location without changing the submitted report", () => {
		// run the actual reporting tool and collect its private decisions
		const accepted: VerifiedInspectionFinding[] = []
		const decisions: InspectionDecision[] = []
		const tool = toReportTool({
			inspectionKind: "performance",
			snapshotFiles,
			addInspectionFinding: (finding) => accepted.push(finding),
			onDecision: (decision) => decisions.push(decision),
		})
		expect(tool.run(report).isError).toBe(false)
		expect(accepted).toMatchObject([{ startLine: 1, focusLine: 2, endLine: 3 }])
		expect(report.endLine).toBe(4)
		// preserve the submitted and stored ends in the private result alone
		expect(decisions).toMatchObject([
			{
				stage: "verification",
				outcome: "clamped",
				filePath: report.filePath,
				line: 2,
				reason: expect.stringContaining("1 to 4 at the last source line 3"),
			},
		])
	})
	test("check supporting ranges with the same evidence rule", () => {
		const primary = { ...report, endLine: 3 }
		const site = { ...report, filePath: "other.ts" }
		const files = new Map([...snapshotFiles, [site.filePath, source] as const])
		expect(verifyPerformanceReport({ ...primary, supportingSites: [site] }, files)).toMatchObject({
			status: "verified",
			corrections: [{ filePath: site.filePath, outcome: "clamped" }],
		})
		expect(verifyPerformanceReport({ ...primary, supportingSites: [{ ...site, focusLine: 4 }] }, files).status).toBe(
			"refused",
		)
	})
	test("reject invalid focus, width, order, blank evidence and absent names even after clipping", () => {
		for (const fields of [
			{ startLine: 0 },
			{ startLine: 4, focusLine: 4 },
			{ startLine: 3, endLine: 2 },
			{ focusLine: 4 },
			{ startLine: 2, focusLine: 1 },
			{ endLine: 201 },
			{ symbolName: "unrelated" },
		]) {
			expect(verifyPerformanceReport({ ...report, ...fields }, snapshotFiles).status).toBe("refused")
		}
		// reject an empty cited line even with a valid module name
		const blank = new Map([[report.filePath, "function listOrders() {\n\n}\n"]])
		expect(verifyPerformanceReport({ ...report, symbolName: MODULE_SYMBOL_NAME }, blank).status).toBe("refused")
	})
	test("require cited text at the module focus when no named symbol is available", () => {
		const moduleReport = { ...report, symbolName: MODULE_SYMBOL_NAME, mechanism: "Calls db.query for every order." }
		expect(verifyPerformanceReport(moduleReport, snapshotFiles).status).toBe("verified")
		expect(
			verifyPerformanceReport({ ...moduleReport, mechanism: "Calls fetchOrders for every order." }, snapshotFiles)
				.status,
		).toBe("refused")
	})
	test("reject a span that still crosses a mapped symbol boundary", () => {
		const files = new Map([[report.filePath, `${source}export const after = 1\n`]])
		const { mapFilesByPath } = toTestSnapshotEvidence(files)
		const result = verifyInspectionFinding({
			inspectionKind: "performance",
			report: { ...report, endLine: 5 },
			snapshotFiles: files,
			mapFilesByPath,
		})
		expect(result).toMatchObject({ status: "refused", reason: expect.stringContaining("not inside listOrders") })
	})
})

// check where a finding in PHP can point: at a call, a worker or a release instruction, and never at a declaration, a
// comment or a word of PHP's syntax alone
import { describe, expect, test } from "bun:test"
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import { readTestSource } from "./sourceReadTestFixtures"
import { type InspectionFindingVerification, verifyInspectionFinding } from "./verifyInspectionFinding"
import { REPORT } from "./verifyInspectionFindingTestFixtures"

describe("a finding about a PHP worker", () => {
	const workerPath = "src/SendReceiptHandler.php"
	const releasePath = "ci/publish.yml"
	const snapshotFiles = new Map([
		[
			workerPath,
			`<?php
namespace App;

use Symfony\\Component\\Messenger\\Attribute\\AsMessageHandler;

#[AsMessageHandler]
final class SendReceiptHandler
{
    public function __invoke(OrderMailer $mailer): void
    {
        # send the receipt
        // send the receipt
        $mailer->send();
    }

    public function total(): int { return $this->orders->sum('total'); }
}
`,
		],
		[releasePath, "steps:\n  - run: kubectl rollout restart deployment/mail\n"],
	])
	const sourceRead = readTestSource(snapshotFiles)
	const verifyWorkerReport = (
		reportFields: object,
		sourceCandidates = sourceRead.candidates,
	): InspectionFindingVerification =>
		verifyInspectionFinding({
			inspectionKind: "performance",
			report: {
				...REPORT,
				subject: "capacityAndDeploys",
				findingType: "deployInterruptsLongWork",
				controlCheckExplanation: "Every release cuts the active job short.",
				...reportFields,
			},
			snapshotFiles,
			mapFilesByPath: new Map(sourceRead.map.files.map((mapFile) => [mapFile.path, mapFile])),
			sourceCandidates,
		})
	const workerLocation = {
		filePath: workerPath,
		symbolName: "SendReceiptHandler",
		startLine: 6,
		endLine: 17,
		focusLine: 6,
	}

	test("moves the history of a worker behind an attribute to the release that restarts it", () => {
		// keep the worker in a pass that did not read the file too, because the line itself says that it registers one
		for (const sourceCandidates of [sourceRead.candidates, []]) {
			const findingVerification = verifyWorkerReport(
				{
					filePath: releasePath,
					symbolName: MODULE_SYMBOL_NAME,
					startLine: 1,
					endLine: 2,
					focusLine: 2,
					supportingSites: [workerLocation],
				},
				sourceCandidates,
			)
			expect(findingVerification).toMatchObject({
				status: "verified",
				inspectionFinding: {
					rolloutWorkerSites: [{ path: workerPath, line: 6, symbolName: "SendReceiptHandler" }],
				},
			})
		}
	})

	test.each([
		["the attribute of the worker", 6, "verified"],
		["the call", 13, "verified"],
		["a method with its body on the same line", 16, "verified"],
		["the declaration of the class", 7, "refused"],
		["the declaration of the method", 9, "refused"],
		["a comment after a hash", 11, "refused"],
		["a comment after two slashes", 12, "refused"],
		["a brace", 10, "refused"],
	])("can point at %s: line %i is %s", (_caseName, focusLine, expectedStatus) => {
		expect(verifyWorkerReport({ ...workerLocation, focusLine }).status).toBe(expectedStatus as "verified" | "refused")
	})
})

test.each([
	["use App\\Client; foreach ($urls as $url) { Client::get($url); }", "verified"],
	["final class Page { public function show() { return Http::get('/'); } }", "verified"],
	["use App\\Client /* the shop's */; Client::get('orders');", "verified"],
	["use App\\Client; // the client of the shop", "refused"],
	["use App\\{Client, Order};", "refused"],
	["final class Page {", "refused"],
	["final class Page { // the page of the shop", "refused"],
	["public function show(): void { # return Http::get('/');", "refused"],
	["public function show($url = 'https://acme.example') { return Http::get($url); }", "verified"],
	["public function show($start = '{# ') { return Http::get($start); }", "verified"],
	["public function show($start = '{# '): void {", "refused"],
	["public function show($start = 'the page\\'s {# ', $end = \"\\\"}\"): void {", "refused"],
	["public function show(): void // it's the page of the shop", "refused"],
	["enum Status: string", "refused"],
])("a finding can point at a line with code beside a declaration: %s is %s", (lineText, expectedStatus) => {
	const findingVerification = verifyInspectionFinding({
		inspectionKind: "performance",
		report: {
			...REPORT,
			subject: "capacityAndDeploys",
			findingType: "deployInterruptsLongWork",
			controlCheckExplanation: "Every release cuts the page short.",
			filePath: "src/page.php",
			symbolName: MODULE_SYMBOL_NAME,
			startLine: 1,
			endLine: 2,
			focusLine: 2,
		},
		snapshotFiles: new Map([["src/page.php", `<?php\n${lineText}\n`]]),
	})
	expect(findingVerification.status).toBe(expectedStatus as "verified" | "refused")
})

test("a citation past the end of a PHP file needs a word of its line that is no syntax", () => {
	const snapshotFiles = new Map([
		["src/orders.php", "<?php\nuse App\\Order;\npublic function list() {\n    return $orders;\n"],
	])
	const verifyModuleReport = (focusLine: number, mechanismText: string): InspectionFindingVerification["status"] =>
		verifyInspectionFinding({
			inspectionKind: "performance",
			report: {
				...REPORT,
				filePath: "src/orders.php",
				symbolName: MODULE_SYMBOL_NAME,
				startLine: 1,
				endLine: 40,
				focusLine,
				mechanism: mechanismText,
			},
			snapshotFiles,
		}).status

	// refuse an explanation that shares only "use" with one line and only "public" with the other
	expect(verifyModuleReport(2, "Pages use a slow query.")).toBe("refused")
	expect(verifyModuleReport(3, "The public page runs a slow query.")).toBe("refused")
	expect(verifyModuleReport(4, "The page holds all $orders in memory.")).toBe("verified")
})

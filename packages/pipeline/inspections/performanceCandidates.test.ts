import { expect, test } from "bun:test"
import type { SourceReaderCandidate } from "@carlnotes/contracts/sourceReader"
import { toSourceReaderFile } from "./inspectionMapTestFixtures"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import { MAX_PROMPT_CANDIDATES } from "./inspectionStaticChecks"
import { collectPerformanceCandidates } from "./performanceCandidates"
import { runTestPerformanceChecks } from "./sourceReadTestFixtures"

// a route in web.php that reaches shop.php. nothing reaches the command
const REPOSITORY_MAP: InspectionRepositoryMap = {
	version: 2,
	digest: "map",
	files: [
		toSourceReaderFile("command.php"),
		toSourceReaderFile("shop.php"),
		toSourceReaderFile("web.php", { routes: [1], references: ["shop.php"] }),
	].map((sourceFile) => ({ ...sourceFile, callers: [] })),
}

/**
 * Returns the database candidates of one check in one file, one for each line.
 */
function toDatabaseCandidates(filePath: string, checkName: string, candidateCount: number): SourceReaderCandidate[] {
	return Array.from({ length: candidateCount }, (_, lineIndex) => ({
		subject: "databaseQueries",
		path: filePath,
		line: lineIndex + 1,
		checkName,
	}))
}

/**
 * Lists the chosen database candidates as `path:line check` in the order of the prompt.
 */
function listDatabaseCandidates(sourceCandidates: SourceReaderCandidate[]): string[] {
	const candidatesBySubject = collectPerformanceCandidates({ sourceCandidates, repositoryMap: REPOSITORY_MAP })
	return (
		candidatesBySubject
			.get("databaseQueries")
			?.map(
				(performanceCandidate) =>
					`${performanceCandidate.path}:${performanceCandidate.line} ${performanceCandidate.checkName}`,
			) ?? []
	)
}

test("a prompt with room for every candidate keeps the reader's order", () => {
	const sourceCandidates = [
		...toDatabaseCandidates("command.php", "unboundedRead", MAX_PROMPT_CANDIDATES - 1),
		...toDatabaseCandidates("web.php", "loopQuery", 1),
	]
	const listedCandidates = listDatabaseCandidates(sourceCandidates)
	expect(listedCandidates).toHaveLength(MAX_PROMPT_CANDIDATES)
	expect(listedCandidates[0]).toBe("command.php:1 unboundedRead")
	expect(listedCandidates.at(-1)).toBe("web.php:1 loopQuery")
})

test("a full prompt takes requests first, then loops, then the first candidate of each file", () => {
	const sourceCandidates = [
		...toDatabaseCandidates("command.php", "loopQuery", MAX_PROMPT_CANDIDATES),
		...toDatabaseCandidates("job.php", "loopQuery", 1),
		...toDatabaseCandidates("shop.php", "unboundedRead", 2),
		...toDatabaseCandidates("shop.php", "loopQuery", 2),
		...toDatabaseCandidates("web.php", "loopQuery", 1),
	]
	const listedCandidates = listDatabaseCandidates(sourceCandidates)
	expect(listedCandidates).toHaveLength(MAX_PROMPT_CANDIDATES)
	expect(listedCandidates.slice(0, 8)).toEqual([
		"shop.php:1 loopQuery",
		"web.php:1 loopQuery",
		"shop.php:2 loopQuery",
		"shop.php:1 unboundedRead",
		"shop.php:2 unboundedRead",
		"command.php:1 loopQuery",
		"job.php:1 loopQuery",
		"command.php:2 loopQuery",
	])
})

test("incremental planning keeps the path of a candidate that a full prompt leaves out", () => {
	const databasePaths = new Set<string>()
	collectPerformanceCandidates({
		sourceCandidates: [
			...toDatabaseCandidates("web.php", "loopQuery", MAX_PROMPT_CANDIDATES),
			...toDatabaseCandidates("command.php", "unboundedRead", 1),
		],
		repositoryMap: REPOSITORY_MAP,
		candidatePathsBySubject: new Map([["databaseQueries", databasePaths]]),
	})
	expect([...databasePaths]).toEqual(["web.php", "command.php"])
})

// a PHP app whose controller calls one service itself and leaves another one to a queued job
const QUEUED_JOB_FILES = new Map([
	["composer.json", String.raw`{ "autoload": { "psr-4": { "App\\": "app/" } } }`],
	[
		"routes/web.php",
		String.raw`<?php
use App\Http\OrderController;
use Illuminate\Support\Facades\Route;
Route::post('/orders', [OrderController::class, 'store']);
`,
	],
	[
		"app/Http/OrderController.php",
		String.raw`<?php
namespace App\Http;
use App\Jobs\SendReceipt;
use App\Services\Rates;
class OrderController
{
    public function store(Rates $rates)
    {
        SendReceipt::dispatch();
        return $rates->load();
    }
}
`,
	],
	[
		"app/Jobs/SendReceipt.php",
		String.raw`<?php
namespace App\Jobs;
use App\Services\Receipts;
use Illuminate\Contracts\Queue\ShouldQueue;
class SendReceipt implements ShouldQueue
{
    public function handle(Receipts $receipts): void
    {
        $receipts->send();
    }
}
`,
	],
	["app/Services/Rates.php", toServiceText("Rates", "load")],
	["app/Services/Receipts.php", toServiceText("Receipts", "send")],
])

/**
 * Returns a PHP service whose one method sends a web request on line 8.
 */
function toServiceText(className: string, methodName: string): string {
	return String.raw`<?php
namespace App\Services;
use Illuminate\Support\Facades\Http;
class ${className}
{
    public function ${methodName}()
    {
        return Http::get('https://api.example.com');
    }
}
`
}

test("a request waits for the service that its controller calls and not for one that only a queued job calls", () => {
	const candidatesBySubject = runTestPerformanceChecks(QUEUED_JOB_FILES)
	expect(candidatesBySubject.get("hotPathIo")).toMatchObject([
		{ path: "app/Services/Rates.php", line: 8, entry: "app/Http/OrderController.php" },
	])

	// expect the job itself as an entry of its own
	expect(
		candidatesBySubject.get("capacityAndDeploys")?.map((performanceCandidate) => performanceCandidate.entry),
	).toEqual(["app/Jobs/SendReceipt.php"])
})

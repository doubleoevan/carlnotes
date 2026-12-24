// what an incremental read follows between PHP files: their references, their calls and the queries that their loops
// run. the source reader maps every file of these tests
import { expect, test } from "bun:test"
import { toInspectableFiles } from "./inspectableFiles"
import { decideInspectionRead } from "./inspectionReadDecision"
import { expandPerformanceReadPaths, expandSecurityReadPaths } from "./inspectionReadDependencies"
import {
	type StoredInspectionMap,
	type StoredInspectionMapFile,
	toStoredInspectionMap,
} from "./inspectionRepositoryMap"
import { readTestMap, readTestSource, TEST_READ_FIELDS, TEST_READ_INPUT } from "./sourceReadTestFixtures"

// a repository whose classes Composer loads from app/. a large file keeps a change small beside the snapshot
function toRepositoryFiles(phpTextsByPath: Record<string, string>): Map<string, string> {
	const phpFiles = Object.entries(phpTextsByPath).map(
		([filePath, phpText]) => [filePath, `<?php\n${phpText}\n`] as const,
	)
	return new Map([
		["composer.json", '{"autoload": {"psr-4": {"App\\\\": "app/"}}}'],
		["src/catalog.ts", `export const catalog = "${"x".repeat(100_000)}"\n`],
		...phpFiles,
	])
}

// the paths that a read of the current files selects after a complete read of the previous files, in path order
function listSelectedPaths(previousFiles: Map<string, string>, currentFiles: Map<string, string>): string[] {
	const readDecision = decideInspectionRead({
		...TEST_READ_INPUT,
		previous: { ...TEST_READ_FIELDS, map: toStoredInspectionMap(readTestMap(previousFiles)) },
		current: readTestMap(currentFiles),
	})
	expect(readDecision).toMatchObject({ mode: "incremental", reasons: [] })
	return [...readDecision.paths].sort()
}

// the paths that a read selects if one file has a new comment
function listPathsSelectedForChange(snapshotFiles: Map<string, string>, changedPath: string): string[] {
	return listSelectedPaths(
		snapshotFiles,
		new Map(snapshotFiles).set(changedPath, `${snapshotFiles.get(changedPath)}// changed\n`),
	)
}

// a service, the controller that gets the service from Laravel, the controller's route and a class that no file uses
const SERVICE_PATH = "app/Services/OrderService.php"
const CONTROLLER_PATH = "app/Http/Controllers/OrderController.php"
const ROUTES_PATH = "routes/web.php"
const ORDER_FILES = {
	[SERVICE_PATH]:
		"namespace App\\Services;\nclass OrderService {\n    public function total(int $id): int { return $id; }\n}",
	[CONTROLLER_PATH]:
		"namespace App\\Http\\Controllers;\nuse App\\Services\\OrderService;\nclass OrderController {\n    public function __construct(private OrderService $orders) {}\n    public function show(int $id) { return $this->orders->total($id); }\n}",
	[ROUTES_PATH]:
		"use App\\Http\\Controllers\\OrderController;\nRoute::get('/orders/{id}', [OrderController::class, 'show']);",
	"app/Services/PriceList.php": "namespace App\\Services;\nclass PriceList {}",
}

test("a changed class brings in its caller and the route of its caller", () => {
	const snapshotFiles = toRepositoryFiles(ORDER_FILES)
	expect(listPathsSelectedForChange(snapshotFiles, SERVICE_PATH)).toEqual([CONTROLLER_PATH, SERVICE_PATH, ROUTES_PATH])
})

test("a changed class behind a facade brings in the facade and the file that calls through it", () => {
	const totalsPath = "app/Services/OrderTotals.php"
	const facadePath = "app/Facades/Totals.php"
	const reportPath = "app/Http/Controllers/ReportController.php"
	const snapshotFiles = toRepositoryFiles({
		[totalsPath]:
			"namespace App\\Services;\nclass OrderTotals {\n    public function forOrder(int $id): int { return $id; }\n}",
		[facadePath]:
			"namespace App\\Facades;\nuse App\\Services\\OrderTotals;\nuse Illuminate\\Support\\Facades\\Facade;\nclass Totals extends Facade {\n    protected static function getFacadeAccessor() { return OrderTotals::class; }\n}",
		[reportPath]:
			"namespace App\\Http\\Controllers;\nuse App\\Facades\\Totals;\nclass ReportController {\n    public function show(int $id) { return Totals::forOrder($id) + Totals::forOrder($id + 1); }\n}",
	})
	expect(listPathsSelectedForChange(snapshotFiles, totalsPath)).toEqual([facadePath, reportPath, totalsPath])

	// expect the baseline to store the two calls through the facade once, as a name and a path
	expect(findStoredFile(snapshotFiles, reportPath)?.calls).toEqual([{ name: "forOrder", path: facadePath }])
})

test.each([
	["config/app.php", "return ['aliases' => ['Orders' => App\\Services\\OrderService::class]];"],
	["bootstrap/aliases.php", "class_alias(\\App\\Services\\OrderService::class, 'Orders');"],
])(
	"a changed class behind an alias of %s brings in the alias and the file that calls through it",
	(aliasPath, aliasText) => {
		const scriptPath = "scripts/total.php"
		const snapshotFiles = toRepositoryFiles({
			[SERVICE_PATH]: ORDER_FILES[SERVICE_PATH] ?? "",
			[aliasPath]: aliasText,
			[scriptPath]: "echo Orders::total(7);",
		})
		expect(listPathsSelectedForChange(snapshotFiles, SERVICE_PATH)).toEqual([SERVICE_PATH, aliasPath, scriptPath])
	},
)

test.each([
	["trait", "app/Models/Payable.php", "trait Payable", "class Order { use Payable; }"],
	["parent class", "app/Models/Document.php", "abstract class Document", "class Order extends Document {}"],
])(
	"a changed %s brings in a file that calls the method on a class with it",
	(_, declaringPath, declarationText, orderClass) => {
		const jobPath = "app/Jobs/InvoiceJob.php"
		const snapshotFiles = toRepositoryFiles({
			[declaringPath]: `namespace App\\Models;\n${declarationText} {\n    public function markPaid(): void {}\n}`,
			"app/Models/Order.php": `namespace App\\Models;\n${orderClass}`,
			[jobPath]:
				"namespace App\\Jobs;\nuse App\\Models\\Order;\nclass InvoiceJob {\n    public function handle(Order $order) { $order->markPaid(); }\n}",
		})
		expect(listPathsSelectedForChange(snapshotFiles, declaringPath)).toEqual(
			[jobPath, declaringPath, "app/Models/Order.php"].sort(),
		)
	},
)

test("a deleted or renamed class brings in the unchanged files that used it at the last read", () => {
	const previousFiles = toRepositoryFiles(ORDER_FILES)

	// give the class another name in its file
	const filesAfterClassRename = new Map(previousFiles)
	const renamedClassText = previousFiles.get(SERVICE_PATH)?.replace("class OrderService", "class OrderDesk") ?? ""
	filesAfterClassRename.set(SERVICE_PATH, renamedClassText)
	expect(listSelectedPaths(previousFiles, filesAfterClassRename)).toEqual([CONTROLLER_PATH, SERVICE_PATH, ROUTES_PATH])

	// delete the file, or move it with the class
	const filesAfterDeletion = new Map(previousFiles)
	filesAfterDeletion.delete(SERVICE_PATH)
	expect(listSelectedPaths(previousFiles, filesAfterDeletion)).toEqual([CONTROLLER_PATH, ROUTES_PATH])
	const filesAfterMove = new Map(filesAfterDeletion).set("app/Services/OrderDesk.php", renamedClassText)
	expect(listSelectedPaths(previousFiles, filesAfterMove)).toEqual([
		CONTROLLER_PATH,
		"app/Services/OrderDesk.php",
		ROUTES_PATH,
	])
})

test("a changed controller brings in the template that it renders", () => {
	const templatePath = "resources/views/orders/index.blade.php"
	const snapshotFiles = toRepositoryFiles({
		[CONTROLLER_PATH]:
			"namespace App\\Http\\Controllers;\nclass OrderController {\n    public function index() { return view('orders.index', ['orders' => []]); }\n}",
	})
	snapshotFiles.set(templatePath, "@foreach ($orders as $order)\n<li>{{ $order->total }}</li>\n@endforeach\n")
	expect(listPathsSelectedForChange(snapshotFiles, CONTROLLER_PATH)).toEqual([CONTROLLER_PATH, templatePath])
})

test("a Performance read leaves out a test that calls a changed class, and a Quality read selects the test", () => {
	const testPath = "tests/Feature/OrderTest.php"
	const snapshotFiles = toRepositoryFiles({
		...ORDER_FILES,
		[testPath]:
			"namespace Tests\\Feature;\nuse App\\Services\\OrderService;\nclass OrderTest {\n    public function test_total() { (new OrderService())->total(7); }\n}",
	})

	// read the files that each kind selects from the tree
	const listPathsOfKind = (inspectionKind: "performance" | "quality"): string[] => {
		const treeEntries = [...snapshotFiles].map(([filePath, fileText]) => ({ path: filePath, size: fileText.length }))
		const selectedFiles = toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind }).files
		const selectedPaths = new Set(selectedFiles.map((selectedFile) => selectedFile.path))
		const filesOfKind = new Map([...snapshotFiles].filter(([filePath]) => selectedPaths.has(filePath)))
		return listPathsSelectedForChange(filesOfKind, SERVICE_PATH)
	}

	// expect no entry for the test in the map of Performance, which selects no test, so no widened read can add it
	expect(listPathsOfKind("performance")).toEqual([CONTROLLER_PATH, SERVICE_PATH, ROUTES_PATH])
	expect(listPathsOfKind("quality")).toEqual([CONTROLLER_PATH, SERVICE_PATH, ROUTES_PATH, testPath])
})

test("the baseline keeps the references of direct calls and stores no direct call", () => {
	const storedController = findStoredFile(toRepositoryFiles(ORDER_FILES), CONTROLLER_PATH)
	expect(storedController?.references).toEqual([SERVICE_PATH])
	expect(storedController?.calls).toEqual([])
})

// a file of the map that a read's evidence stores
function findStoredFile(snapshotFiles: Map<string, string>, filePath: string): StoredInspectionMapFile | undefined {
	return toStoredInspectionMap(readTestMap(snapshotFiles)).files.find((mapFile) => mapFile.path === filePath)
}

// a routes file with a page, a middleware and two controllers that each dispatch a job of their own
const TEMPLATE_PATH = "resources/views/welcome.blade.php"
const MIDDLEWARE_PATH = "app/Http/Middleware/OwnsStore.php"
const MAIL_PATHS = ["app/Http/Controllers/MailController.php", "app/Jobs/SendMails.php"] as const
const STOCK_PATHS = ["app/Http/Controllers/StockController.php", "app/Jobs/CountStock.php"] as const
const ROUTE_LIST_FILES = toRepositoryFiles({
	[ROUTES_PATH]: `use App\\Http\\Controllers\\{MailController, StockController};
use App\\Http\\Middleware\\OwnsStore;
Route::view('/', 'welcome');
Route::post('/mails', [MailController::class, 'run'])->middleware(OwnsStore::class);
Route::post('/stock', [StockController::class, 'run'])->middleware(OwnsStore::class);`,
	[MIDDLEWARE_PATH]:
		"namespace App\\Http\\Middleware;\nclass OwnsStore {\n    public function handle($request, $next) { return $next($request); }\n}",
	[MAIL_PATHS[0]]: toJobControllerText("MailController", "SendMails"),
	[MAIL_PATHS[1]]: toQueuedJobText("SendMails"),
	[STOCK_PATHS[0]]: toJobControllerText("StockController", "CountStock"),
	[STOCK_PATHS[1]]: toQueuedJobText("CountStock"),
}).set(TEMPLATE_PATH, "<h1>Stock and mail</h1>\n")

function toJobControllerText(className: string, jobName: string): string {
	return `namespace App\\Http\\Controllers;\nuse App\\Jobs\\${jobName};\nclass ${className} {\n    public function run() { ${jobName}::dispatch(); }\n}`
}

function toQueuedJobText(className: string): string {
	return `namespace App\\Jobs;\nuse Illuminate\\Contracts\\Queue\\ShouldQueue;\nclass ${className} implements ShouldQueue {\n    public function handle(): void {}\n}`
}

// the map of the last read, which saw another text of the changed file
function toPreviousMap(changedPath: string): StoredInspectionMap {
	const previousFileText = `${ROUTE_LIST_FILES.get(changedPath)}// old\n`
	return toStoredInspectionMap(readTestMap(new Map(ROUTE_LIST_FILES).set(changedPath, previousFileText)))
}

test("a Performance read of a changed controller adds no job of another controller in the routes file", () => {
	const sourceRead = readTestSource(ROUTE_LIST_FILES)
	const listAddedPaths = (changedPath: string): string[] | undefined =>
		expandPerformanceReadPaths(ROUTE_LIST_FILES, sourceRead, toPreviousMap(changedPath), {
			paths: [changedPath],
			removed: [],
			remainingBytes: 5000,
		})?.sort()
	expect(listAddedPaths(MAIL_PATHS[0])).toEqual([...MAIL_PATHS, MIDDLEWARE_PATH, ROUTES_PATH].sort())

	// expect every job behind the routes file and its middleware
	const everyRelatedPath = [...MAIL_PATHS, ...STOCK_PATHS, MIDDLEWARE_PATH, ROUTES_PATH].sort()
	expect(listAddedPaths(MIDDLEWARE_PATH)).toEqual(everyRelatedPath)
	expect(listAddedPaths(ROUTES_PATH)).toEqual(everyRelatedPath)
})

test("a Security read of a changed controller adds the middleware of its route and no other controller", () => {
	const repositoryMap = readTestMap(ROUTE_LIST_FILES)
	const listAddedPaths = (changedPath: string): string[] | undefined => {
		const selectedPaths = [...new Set([changedPath, ROUTES_PATH])]
		return expandSecurityReadPaths(repositoryMap, selectedPaths, 5000, toPreviousMap(changedPath))?.sort()
	}
	expect(listAddedPaths(MAIL_PATHS[0])).toEqual([...MAIL_PATHS, MIDDLEWARE_PATH, ROUTES_PATH].sort())

	// expect both controllers and the page of the list behind a changed middleware or a changed routes file
	const routedPaths = [MAIL_PATHS[0], STOCK_PATHS[0], MIDDLEWARE_PATH, TEMPLATE_PATH, ROUTES_PATH].sort()
	expect(listAddedPaths(MIDDLEWARE_PATH)).toEqual(routedPaths)
	expect(listAddedPaths(ROUTES_PATH)).toEqual(routedPaths)
})

test("a changed query brings the loop that calls it through an interface into the read", () => {
	const snapshotFiles = toRepositoryFiles({
		"app/Contracts/CustomerFinder.php":
			"namespace App\\Contracts;\ninterface CustomerFinder {\n    public function find(int $id);\n}",
		"app/Repositories/CustomerRepository.php":
			"namespace App\\Repositories;\nuse App\\Contracts\\CustomerFinder;\nuse Illuminate\\Support\\Facades\\DB;\nclass CustomerRepository implements CustomerFinder {\n    public function find(int $id) { return DB::table('customers')->find($id); }\n}",
		"app/Services/Report.php":
			"namespace App\\Services;\nuse App\\Contracts\\CustomerFinder;\nclass Report {\n    public function __construct(private CustomerFinder $customers) {}\n    public function run(array $ids) {\n        foreach ($ids as $id) { $this->customers->find($id); }\n    }\n}",
	})

	// expect the query of the class behind the interface
	const sourceRead = readTestSource(snapshotFiles)
	expect(sourceRead.candidates).toContainEqual({
		subject: "databaseQueries",
		path: "app/Services/Report.php",
		line: 7,
		checkName: "loopQuery",
		checkObservation: "PHP CustomerFinder->find",
		queryPath: "app/Repositories/CustomerRepository.php",
		queryLine: 6,
	})

	// select the loop with the change of the class
	const readDecision = { paths: ["app/Repositories/CustomerRepository.php"], removed: [], remainingBytes: 5000 }
	const expandedPaths = expandPerformanceReadPaths(snapshotFiles, sourceRead, undefined, readDecision)
	expect(expandedPaths).toContain("app/Services/Report.php")
})

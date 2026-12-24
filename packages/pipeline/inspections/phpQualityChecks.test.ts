// check the Quality leads of PHP files: length, nesting, many types in one file, module boundaries and copies, and no
// claim that a PHP file, class, function or package is unused
import { expect, test } from "bun:test"
import { incrementalClonePaths } from "./incrementalClonePaths"
import { withoutPhpImports } from "./inspectionClonePairs"
import { findTestClones, listTestQualityLeads } from "./sourceReadTestFixtures"

test("a long method and a deeply nested function are Structure leads, with the closures in them", async () => {
	const snapshotFiles = new Map([
		[
			"app/Services/OrderExport.php",
			[
				"<?php",
				"namespace App\\Services;",
				"class OrderExport",
				"{",
				"    public function write(array $orders): void",
				"    {",
				...Array.from({ length: 80 }, (_, rowIndex) => `        $this->writeRow($orders[${rowIndex}]);`),
				"    }",
				"}",
			].join("\n"),
		],
		[
			"app/Services/totals.php",
			`<?php
function total(array $orders): int
{
    $sum = 0;
    foreach ($orders as $order) {
        if ($order->isPaid) {
            array_map(function ($line) use (&$sum) {
                foreach ($line->items as $item) {
                    if ($item->price > 0) {
                        while ($item->next()) {
                            $sum += $item->price;
                        }
                    }
                }
            }, $order->lines);
        }
    }
    return $sum;
}
`,
		],
	])
	const qualityLeads = await listTestQualityLeads(snapshotFiles)
	expect(qualityLeads.filter((qualityLeadText) => qualityLeadText.startsWith("functionStructure"))).toEqual([
		"functionStructure app/Services/OrderExport.php:5 MethodDeclaration",
		"functionStructure app/Services/totals.php:9 IfStatement",
	])
})

test("a long file and a file with three types are Structure leads, and many functions in a short file are none", async () => {
	const snapshotFiles = new Map([
		// the names of WordPress's classes can start with a lowercase letter
		["includes/tables.php", "<?php\nclass wpdb {}\ninterface Table {}\nenum Status { case Open; }\n"],
		[
			"includes/helpers.php",
			`<?php\nclass Helpers {}\n${Array.from({ length: 9 }, (_, functionIndex) => `function Helper_${functionIndex}() {}`).join("\n")}\n`,
		],
		["includes/rows.php", `<?php\nfunction rows() {}\n${"\n".repeat(400)}`],
	])
	expect(await listTestQualityLeads(snapshotFiles)).toEqual([
		"fileStructure includes/rows.php:1 403 lines, 0 public declarations",
		"fileStructure includes/tables.php:1 5 lines, 3 public declarations",
	])
})

test("two models that name each other are no import cycle", async () => {
	const snapshotFiles = new Map([
		["composer.json", '{ "autoload": { "psr-4": { "App\\\\": "app/" } } }'],
		[
			"app/Models/Order.php",
			"<?php\nnamespace App\\Models;\nclass Order { function customer() { return $this->belongsTo(Customer::class); } }\n",
		],
		[
			"app/Models/Customer.php",
			"<?php\nnamespace App\\Models;\nclass Customer { function orders() { return $this->hasMany(Order::class); } }\n",
		],
		// a cycle between two scripts stays a lead
		["web/a.ts", 'import { b } from "./b"\nexport const a = () => b()\n'],
		["web/b.ts", 'import { a } from "./a"\nexport const b = () => a()\n'],
	])
	expect(await listTestQualityLeads(snapshotFiles)).toEqual([expect.stringContaining("possibleImportCycle web/b.ts:1")])
})

test("no PHP file, class, function or Composer package is called unused, and scripts keep their leads", async () => {
	const snapshotFiles = new Map([
		[
			"composer.json",
			'{ "require": { "acme/unused": "^1.0" }, "autoload": { "psr-4": { "App\\\\": "app/" }, "files": ["app/helpers.php"] } }',
		],
		// a route text, a provider in the settings, a helper that a template calls and a class that no file names
		["routes/web.php", "<?php\nRoute::get('/orders', 'OrderController@index');\n"],
		[
			"app/Http/Controllers/OrderController.php",
			"<?php\nnamespace App\\Http\\Controllers;\nclass OrderController { public function index() { return view('orders'); } }\n",
		],
		["config/app.php", "<?php\nreturn ['providers' => ['App\\Providers\\BillingProvider']];\n"],
		["app/Providers/BillingProvider.php", "<?php\nnamespace App\\Providers;\nclass BillingProvider {}\n"],
		["app/helpers.php", "<?php\nfunction money(int $cents): string { return '€' . $cents; }\n"],
		["resources/views/orders.blade.php", "<p>{{ money($total) }}</p>\n"],
		["app/Services/Unnamed.php", "<?php\nnamespace App\\Services;\nclass Unnamed {}\n"],
		// a require of a changing path loads PHP, so the scripts beside it stay traceable
		[
			"app/loader.php",
			"<?php\nfunction load($path) { return require $path; }\nfunction again($path) { require($path); }\n",
		],
		["src/main.ts", 'import { toCents } from "./rates"\nconsole.log(toCents(1))\n'],
		[
			"src/rates.ts",
			"export const toCents = (euros: number) => euros * 100\nexport const toEuros = (cents: number) => cents / 100\n",
		],
		["src/legacy.ts", "export const legacyRate = 1\n"],
	])
	expect(await listTestQualityLeads(snapshotFiles)).toEqual([
		"noStaticCallers src/legacy.ts:1 No static path from a known entry. Verify dynamic consumers.",
		"unusedExport src/rates.ts:2 toEuros",
	])

	// expect no entry of the scripts in PHP's routes folder
	snapshotFiles.delete("src/main.ts")
	expect(await listTestQualityLeads(snapshotFiles)).toEqual([])
})

test("a class of another project breaks a module rule", async () => {
	const snapshotFiles = new Map([
		["AGENTS.md", "- `packages/orders` must not import `packages/billing`\n"],
		[
			"composer.json",
			'{ "autoload": { "psr-4": { "Acme\\\\Orders\\\\": "packages/orders/src/", "Acme\\\\Billing\\\\": "packages/billing/src/" } } }',
		],
		[
			"packages/orders/src/Order.php",
			"<?php\nnamespace Acme\\Orders;\nuse Acme\\Billing\\Invoice;\nclass Order { function invoice() { return new Invoice(); } }\n",
		],
		["packages/billing/src/Invoice.php", "<?php\nnamespace Acme\\Billing;\nclass Invoice {}\n"],
	])
	expect(await listTestQualityLeads(snapshotFiles)).toEqual([
		"moduleBoundary packages/orders/src/Order.php:1 AGENTS.md:1",
	])
})

test("equal imports are no copy, and an equal block below them is one", async () => {
	// nine imports with more than 50 words and signs, on one line each and as one list
	const importedNames = ["Address", "Bundle", "Cook", "Customer", "Order", "Recipe", "Review", "Supplier", "User"]
	const importLines = importedNames.map((className) => `use App\\Models\\${className};`).join("\n")
	const importList = `use App\\Models\\{\n${importedNames.map((className) => `    ${className},`).join("\n")}\n};`
	const toClassText = (className: string, importText: string, methodText = ""): string =>
		`<?php\n\nnamespace App\\Services;\n\n${importText}\n\nfinal class ${className}\n{${methodText}}\n`
	const snapshotFiles = new Map([
		["app/Services/Invoices.php", toClassText("Invoices", importLines)],
		["app/Services/Payouts.php", toClassText("Payouts", importLines)],
		["app/Services/Refunds.php", toClassText("Refunds", importList)],
		["app/Services/Shipments.php", toClassText("Shipments", importList)],
	])
	expect(findTestClones(snapshotFiles)).toEqual({ pairs: [], complete: true })
	expect(
		await incrementalClonePaths(
			{ paths: ["app/Services/Invoices.php"], remainingBytes: 10_000 },
			streamFiles(snapshotFiles),
		),
	).toEqual(["app/Services/Invoices.php"])

	// expect the lines of the block in the pair, in the whole search and in the search of an incremental read
	const methodText = `
    public function total(array $orders): int
    {
        $total = 0;
        foreach ($orders as $order) {
            $total += $order->price * $order->quantity;
            $total -= $order->discount;
            $total += $order->shipping;
        }
        return $total;
    }
`
	snapshotFiles.set("app/Services/Invoices.php", toClassText("Invoices", importLines, methodText))
	snapshotFiles.set("app/Services/Refunds.php", toClassText("Refunds", importList, methodText))
	expect(findTestClones(snapshotFiles).pairs).toEqual([
		{
			left: { path: "app/Services/Invoices.php", line: 16, endLine: 27 },
			right: { path: "app/Services/Refunds.php", line: 18, endLine: 29 },
		},
	])
	expect(
		await incrementalClonePaths(
			{ paths: ["app/Services/Invoices.php"], remainingBytes: 10_000 },
			streamFiles(snapshotFiles),
		),
	).toEqual(["app/Services/Invoices.php", "app/Services/Refunds.php"])
})

test.each([
	`use ${"\\".repeat(200_000)}`,
	`use ${"App\\Order, ".repeat(20_000)}(`,
	`${"use App\\Order\n".repeat(15_000)}(`,
	`${" ".repeat(200_000)}use`,
])("a crafted run of imports is read in linear time", (craftedText) => {
	// 200 KB of each crafted run, which a nested search would read in quadratic time
	const startedAt = performance.now()
	withoutPhpImports(craftedText)
	expect(performance.now() - startedAt).toBeLessThan(500)
})

// the files one at a time, as the reader child receives them
async function* streamFiles(snapshotFiles: Map<string, string>): AsyncGenerator<[string, string]> {
	yield* snapshotFiles
}

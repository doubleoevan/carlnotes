// check which PHP files and templates a subject reads: the files that hold its operations, the files that limit them
// and the files that draw a page or a screen
import { expect, test } from "bun:test"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { inspectionSubjectPaths } from "./inspectionScopes"
import { readTestMap } from "./sourceReadTestFixtures"

// the files that a subject reads of a selection with no static check candidate
function listSubjectPaths(inspectionSubject: InspectionSubject, snapshotFiles: Map<string, string>): string[] {
	return [
		...inspectionSubjectPaths({
			subject: inspectionSubject,
			files: snapshotFiles,
			map: readTestMap(snapshotFiles),
			candidates: [],
		}),
	].sort()
}

test("PHP operations keep their files in scope under the names that only PHP gives them", () => {
	const operationsBySubject: [InspectionSubject, string][] = [
		["databaseQueries", "Redis::get($key)"],
		["databaseQueries", "$this->load(EntityManagerInterface::class)"],
		["aiCalls", "OpenAI::client($key)"],
		["aiCalls", "wp_ai_client_prompt($text)->generate_text()"],
		["capacityAndDeploys", "pcntl_async_signals(true)"],
		["capacityAndDeploys", "$order->onQueue('mail')"],
		["concurrencyAndJobs", "dispatch(new SendReceipt($order))"],
		["concurrencyAndJobs", "$this->bus->dispatch(new SendReceipt($order))"],
		["injection", "passthru($command)"],
		["cryptography", "openssl_encrypt($text, 'aes-256-ecb', $key)"],
		["configuration", "session_set_cookie_params(['secure' => false])"],
	]
	for (const [inspectionSubject, operationText] of operationsBySubject) {
		// put the same words in a TypeScript file, which changes no scope, and add a file with no operation
		const snapshotFiles = new Map([
			["run.php", `<?php\n${operationText};\n`],
			["src/run.ts", `${operationText};\n`],
			["src/Total.php", "<?php\nreturn array_sum($amounts);\n"],
		])
		expect({ operation: operationText, paths: listSubjectPaths(inspectionSubject, snapshotFiles) }).toEqual({
			operation: operationText,
			paths: ["run.php"],
		})
	}
})

test("an attribute is code in PHP, and a comment line is none", () => {
	const snapshotFiles = new Map([
		["src/SendReceipt.php", "<?php\n#[WithoutOverlapping]\nclass SendReceipt\n{\n}\n"],
		["src/Receipt.php", "<?php\n# WithoutOverlapping\nclass Receipt\n{\n}\n"],
	])
	expect(listSubjectPaths("capacityAndDeploys", snapshotFiles)).toEqual(["src/SendReceipt.php"])
})

test("ordinary PHP code gives AI guardrails, Cryptography and Concurrency no file", () => {
	const snapshotFiles = new Map([
		[
			"app/Services/Inbox.php",
			`<?php
namespace App\\Services;

class Inbox
{
    public function count(Chat $chat, Collection $items): int
    {
        foreach ($items->all() as $item) {
            $chat->messages($item);
        }
        return $chat->total();
    }
}
`,
		],
	])
	for (const inspectionSubject of ["aiCalls", "cryptography", "concurrencyAndJobs"] as const) {
		expect(listSubjectPaths(inspectionSubject, snapshotFiles)).toEqual([])
	}
})

test("a PHP file that sets a limit joins the files of the operation that it limits", () => {
	const snapshotFiles = new Map([
		["app/Services/Coach.php", "<?php\nuse OpenAI\\Laravel\\Facades\\OpenAI;\nOpenAI::chat()->create($request);\n"],
		["app/Support/RetryConfig.php", "<?php\nreturn ['attempts' => 3];\n"],
		["app/Jobs/SendReceipt.php", "<?php\nclass SendReceipt {}\n"],
		["config/horizon.php", "<?php\nreturn ['maxProcesses' => 10];\n"],
		["app/Models/Order.php", "<?php\nclass Order {}\n"],
	])
	expect(listSubjectPaths("aiCalls", snapshotFiles)).toEqual(["app/Services/Coach.php", "app/Support/RetryConfig.php"])
	expect(listSubjectPaths("capacityAndDeploys", snapshotFiles)).toEqual([
		"app/Jobs/SendReceipt.php",
		"config/horizon.php",
	])
})

test("a Laravel application's templates are frontend code, with the controller that renders one", () => {
	const snapshotFiles = new Map([
		["composer.json", '{"autoload": {"psr-4": {"App\\\\": "app/"}}}'],
		[
			"app/Http/Controllers/OrderController.php",
			"<?php\nnamespace App\\Http\\Controllers;\n\nclass OrderController\n{\n    public function index()\n    {\n        return view('orders.index');\n    }\n}\n",
		],
		[
			"app/Http/Controllers/ExportController.php",
			"<?php\nnamespace App\\Http\\Controllers;\n\nclass ExportController\n{\n    public function index()\n    {\n        return response()->json([]);\n    }\n}\n",
		],
		["app/Models/Order.php", "<?php\nnamespace App\\Models;\n\nclass Order\n{\n}\n"],
		["resources/views/orders/index.blade.php", "<h1>Orders</h1>\n"],
	])
	expect(listSubjectPaths("frontendRenderingAndBundle", snapshotFiles)).toEqual([
		"app/Http/Controllers/OrderController.php",
		"resources/views/orders/index.blade.php",
	])
})

test.each<[string, string]>([
	["templates/order/index.html.twig", "<h1>{{ order.id }}</h1>\n"],
	["design/order.phtml", "<?php echo $order->id;\n"],
	["wp-content/themes/shop/single.php", "<?php get_header(); ?>\n<main>\n<?php the_content(); ?>\n</main>\n"],
	["legacy/orders.php", "<!DOCTYPE html>\n<html>\n<?php include 'rows.php'; ?>\n</html>\n"],
	["app/Livewire/Cart.php", "<?php\nuse Livewire\\Component;\nclass Cart extends Component {}\n"],
	[
		"app/Filament/OrderResource.php",
		"<?php\nuse Filament\\Resources\\Resource;\nclass OrderResource extends Resource {}\n",
	],
])("a PHP file that draws a page or a screen is frontend code: %s", (filePath, fileText) => {
	// add the theme's functions and the user, which hold PHP alone. the user only says who can open the panel
	const snapshotFiles = new Map([
		[filePath, fileText],
		["wp-content/themes/shop/functions.php", "<?php\nadd_theme_support('menus');\n"],
		[
			"app/Models/User.php",
			"<?php\nuse Filament\\Models\\Contracts\\FilamentUser;\nclass User implements FilamentUser {}\n",
		],
	])
	expect(listSubjectPaths("frontendRenderingAndBundle", snapshotFiles)).toEqual([filePath])
})

const NEW_LARAVEL_FILES: [string, string][] = [
	["resources/css/app.css", "@import 'tailwindcss';\n"],
	["resources/js/app.js", "import './bootstrap';\n"],
	["resources/js/bootstrap.js", "import axios from 'axios';\nwindow.axios = axios;\n"],
	["vite.config.js", "import laravel from 'laravel-vite-plugin';\nexport default { plugins: [laravel()] };\n"],
	["resources/views/welcome.blade.php", '<a href="https://laracasts.com">Laracasts</a>\n'],
]
const MAIL_AND_ERROR_FILES: [string, string][] = [
	["resources/views/emails/order.blade.php", "<p>Your order is on its way.</p>\n"],
	["resources/views/mail/invoice.blade.php", "<p>Your invoice</p>\n"],
	["resources/views/errors/404.blade.php", "<h1>Not found</h1>\n"],
	["templates/bundles/TwigBundle/Exception/error404.html.twig", "<h1>Not found</h1>\n"],
]

test.each<[string, [string, string][]]>([
	[
		"an API with a namespace and a folder that sound like a frontend",
		[
			["src/Web/OrderController.php", "<?php\nnamespace App\\Web;\nclass OrderController {}\n"],
			["client/OrderClient.php", "<?php\nnamespace Client;\nclass OrderClient {}\n"],
			["public/index.php", "<?php\nrequire __DIR__ . '/../vendor/autoload.php';\n"],
		],
	],
	["an API with the frontend files of a new Laravel project", NEW_LARAVEL_FILES],
	["mail templates and error pages alone", MAIL_AND_ERROR_FILES],
])("a PHP project with no screen has no frontend file: %s", (_name, fileEntries) => {
	expect(listSubjectPaths("frontendRenderingAndBundle", new Map(fileEntries))).toEqual([])
})

test.each<[string, string, [string, string][]]>([
	["resources/views/welcome.blade.php", "<h1>Welcome to the shop</h1>\n", NEW_LARAVEL_FILES],
	["resources/js/app.js", "createRoot(document.body).render('Orders')\n", NEW_LARAVEL_FILES],
	["resources/views/orders/index.blade.php", "<h1>Orders</h1>\n", MAIL_AND_ERROR_FILES],
])("one screen brings in the files that prove none on their own: %s", (screenPath, screenText, fileEntries) => {
	const snapshotFiles = new Map([...fileEntries, [screenPath, screenText]])
	expect(listSubjectPaths("frontendRenderingAndBundle", snapshotFiles)).toEqual([...snapshotFiles.keys()].sort())
})

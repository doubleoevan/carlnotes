// check which package each use in PHP code binds to
import { expect, test } from "bun:test"
import { readDependencies } from "./packageDependencies"
import { toComposerLock, toComposerManifest } from "./phpPackageTestFixtures"
import { readTestDependencies, readTestSource } from "./sourceReadTestFixtures"

const GUZZLE_PACKAGE = { name: "guzzlehttp/guzzle", version: "7.8.1", classPrefixes: ["GuzzleHttp\\"] }
const PSR_MESSAGE_PACKAGE = { name: "psr/http-message", version: "2.0", classPrefixes: ["Psr\\Http\\Message\\"] }

// name the call sites of each package that has at least one
function listCallSites(testDependencies: ReturnType<typeof readTestDependencies>): Record<string, string[]> {
	return Object.fromEntries(
		testDependencies.dependencies
			.filter(({ packageCallSites }) => packageCallSites.length > 0)
			.map((phpDependency) => [
				`${phpDependency.workspace}: ${phpDependency.packageName}`,
				phpDependency.packageCallSites.map(
					(callSite) => `${callSite.filePath}:${callSite.line} ${callSite.symbolName} ${callSite.api}`,
				),
			]),
	)
}

test("a use binds to the package whose prefix covers its class or its function", () => {
	const composerManifest = toComposerManifest({
		"guzzlehttp/guzzle": "^7.8",
		"phpunit/phpunit": "^11",
		"symfony/console": "^7",
		"symfony/symfony": "^7",
		"twig/twig": "^1",
	})
	const composerLock = toComposerLock({
		packages: [
			GUZZLE_PACKAGE,
			PSR_MESSAGE_PACKAGE,
			{ name: "phpunit/phpunit", version: "11.5.2", lockEntryFields: { autoload: { classmap: ["src/"] } } },
			{ name: "symfony/symfony", version: "v7.4.0", classPrefixes: ["Symfony\\Component\\"] },
			{ name: "symfony/console", version: "v7.4.0", classPrefixes: ["Symfony\\Component\\Console\\"] },
			{ name: "twig/twig", version: "v1.42.0", lockEntryFields: { autoload: { "psr-0": { Twig_: "lib/" } } } },
		],
	})
	const priceReaderText = [
		"<?php",
		"namespace App;",
		"use GuzzleHttp\\Client as HttpClient;",
		"use GuzzleHttp\\Exception\\RequestException;",
		"use Psr\\Http\\Message\\ResponseInterface;",
		"use Symfony\\Component\\Console\\Application;",
		"use Symfony\\Component\\Mime\\Email;",
		"use function GuzzleHttp\\choose_handler;",
		"class PriceReader {",
		"    public function __construct(private HttpClient $client) {}",
		"    public function read(ResponseInterface $response): void {",
		"        $this->client->sendRequest($response->getBody());",
		"        new Application();",
		"        (new Email())->subject('Prices');",
		"        choose_handler();",
		"        new \\Twig_Environment();",
		"        new \\Acme\\Kettle();",
		"        \\PHPUnit\\Framework\\Assert::assertTrue(true);",
		"    }",
		"}",
	].join("\n")
	const testDependencies = readTestDependencies(
		new Map([
			["composer.json", composerManifest],
			["composer.lock", composerLock],
			["src/PriceReader.php", priceReaderText],
		]),
	)
	expect(testDependencies.packageCoverageGaps).toMatchObject([{ packageName: "phpunit/phpunit" }])

	// expect no use of psr/http-message, which is no requirement of the project, of the kettle, whose prefix no package
	// has, or of PHPUnit, whose entry in the lock has no prefix
	expect(listCallSites(testDependencies)).toEqual({
		".: guzzlehttp/guzzle": [
			"src/PriceReader.php:12 HttpClient::sendRequest GuzzleHttp\\Client::sendRequest",
			"src/PriceReader.php:15 choose_handler GuzzleHttp\\choose_handler",
		],
		".: symfony/console": ["src/PriceReader.php:13 Application Symfony\\Component\\Console\\Application"],
		".: symfony/symfony": [
			"src/PriceReader.php:14 Email Symfony\\Component\\Mime\\Email",
			"src/PriceReader.php:14 Email::subject Symfony\\Component\\Mime\\Email::subject",
		],
		".: twig/twig": ["src/PriceReader.php:16 Twig_Environment Twig_Environment"],
	})
})

test("two packages with one prefix have no call site, and both stay incomplete", () => {
	const composerManifest = toComposerManifest({ "league/flysystem": "^3", "league/flysystem-local": "^3" })
	const composerLock = toComposerLock({
		packages: [
			{ name: "league/flysystem", version: "3.29.0", classPrefixes: ["League\\Flysystem\\"] },
			{ name: "league/flysystem-local", version: "3.29.0", classPrefixes: ["League\\Flysystem\\"] },
		],
	})
	const testDependencies = readTestDependencies(
		new Map([
			["composer.json", composerManifest],
			["composer.lock", composerLock],
			["src/files.php", "<?php\n(new \\League\\Flysystem\\Filesystem())->listContents('/');\n"],
		]),
	)
	expect(listCallSites(testDependencies)).toEqual({})
	expect(
		testDependencies.dependencies.map((phpDependency) => [
			phpDependency.packageName,
			phpDependency.isPackageCallCoverageIncomplete,
		]),
	).toEqual([
		["league/flysystem", true],
		["league/flysystem-local", true],
	])
})

test("a called name with words between wide spaces is left out, and its package stays incomplete", () => {
	const testDependencies = readTestDependencies(
		new Map([
			["composer.json", toComposerManifest({ "guzzlehttp/guzzle": "^7.8", "psr/http-message": "^2" })],
			["composer.lock", toComposerLock({ packages: [GUZZLE_PACKAGE, PSR_MESSAGE_PACKAGE] })],
			[
				"src/prices.php",
				[
					"<?php",
					"(new \\GuzzleHttp\\Pool())->skip\u2003the\u2003checks();",
					"new \\Psr\\Http\\Message\\Größe();",
				].join("\n"),
			],
		]),
	)
	expect(listCallSites(testDependencies)).toEqual({
		".: guzzlehttp/guzzle": ["src/prices.php:2 Pool GuzzleHttp\\Pool"],
		".: psr/http-message": ["src/prices.php:3 Größe Psr\\Http\\Message\\Größe"],
	})
	expect(testDependencies.dependencies.map((phpDependency) => phpDependency.isPackageCallCoverageIncomplete)).toEqual([
		true,
		false,
	])
})

test("a use binds in the nearest project that requires the package", () => {
	const clientCall = "<?php\n(new \\GuzzleHttp\\Client())->get('/prices');\n"
	const testDependencies = readTestDependencies(
		new Map([
			["composer.json", toComposerManifest({ "guzzlehttp/guzzle": "^7.8" })],
			["composer.lock", toComposerLock({ packages: [GUZZLE_PACKAGE] })],
			["src/prices.php", clientCall],
			// a module with the root's lock that requires the package, and one that leaves it to the root
			["packages/billing/composer.json", toComposerManifest({ "guzzlehttp/guzzle": "^7" })],
			["packages/billing/src/invoices.php", clientCall],
			["packages/mail/composer.json", toComposerManifest({ php: "^8.2" })],
			["packages/mail/src/letters.php", clientCall],
			// a project with a lock of its own that does not install the package
			["apps/shop/composer.json", toComposerManifest({ "psr/http-message": "^2" })],
			["apps/shop/composer.lock", toComposerLock({ packages: [PSR_MESSAGE_PACKAGE] })],
			["apps/shop/src/orders.php", clientCall],
		]),
	)
	const toClientCalls = (filePath: string): string[] => [
		`${filePath}:2 Client GuzzleHttp\\Client`,
		`${filePath}:2 Client::get GuzzleHttp\\Client::get`,
	]
	expect(listCallSites(testDependencies)).toEqual({
		".: guzzlehttp/guzzle": [...toClientCalls("packages/mail/src/letters.php"), ...toClientCalls("src/prices.php")],
		"packages/billing: guzzlehttp/guzzle": toClientCalls("packages/billing/src/invoices.php"),
	})
})

test("an unread PHP file leaves a gap and marks the packages of its own project", () => {
	const snapshotFiles = new Map([
		["apps/api/composer.json", toComposerManifest({ "guzzlehttp/guzzle": "^7.8" })],
		["apps/api/composer.lock", toComposerLock({ packages: [GUZZLE_PACKAGE] })],
		["apps/api/src/prices.php", "<?php\n"],
		["apps/shop/composer.json", toComposerManifest({ "guzzlehttp/guzzle": "^7.8" })],
		["apps/shop/composer.lock", toComposerLock({ packages: [GUZZLE_PACKAGE] })],
	])
	const packageUsage = readTestSource(snapshotFiles, "upgrades")
	const unreadPaths = ["apps/api/src/prices.php"]
	const { dependencies: phpDependencies, packageCoverageGaps } = readDependencies(snapshotFiles, {
		...packageUsage,
		unreadPaths,
	})
	expect(
		phpDependencies.map((phpDependency) => [phpDependency.workspace, phpDependency.isPackageCallCoverageIncomplete]),
	).toEqual([
		["apps/api", true],
		["apps/shop", false],
	])
	expect(packageCoverageGaps).toEqual([
		{
			filePath: "apps/api/src/prices.php",
			packageCoverageReason: "Couldn’t parse this file to check package usage.",
		},
	])
})

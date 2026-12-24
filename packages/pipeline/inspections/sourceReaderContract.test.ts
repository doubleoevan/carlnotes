// the binary's real output for the files of each language, parsed with the contract
import { expect, test } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { type SourceReaderResult, sourceReaderResult } from "@carlnotes/contracts/sourceReader"
import { runSourceReader } from "./sourceReadTestFixtures"

const ordersFiles = new Map([
	["package.json", '{\n\t"name": "orders",\n\t"dependencies": { "hono": "^4.0.0" }\n}\n'],
	[
		"src/app.ts",
		'import { Hono } from "hono"\nimport { findOrders } from "./orders"\nexport const app = new Hono()\nfindOrders()\n',
	],
	["src/orders.ts", "export function findOrders() {\n\treturn eval(query)\n}\n"],
])

test("the binary's real output matches the contract", () => {
	const readerResult = runSourceReaderBinary(ordersFiles, "quality")
	expect(readerResult.files.map((mapFile) => mapFile.path)).toEqual(["package.json", "src/app.ts", "src/orders.ts"])
	expect(readerResult.files[1]).toMatchObject({
		references: ["src/orders.ts"],
		resolvedPackages: ["hono"],
		unresolved: [],
	})
	expect(readerResult.files[1]?.calls).toEqual([{ name: "findOrders", path: "src/orders.ts", line: 4 }])
	expect(readerResult.files[2]?.symbols).toEqual([
		{ name: "findOrders", kind: "function", line: 1, endLine: 3, exported: true },
	])

	// expect the facts of the packages
	expect(readerResult.packageCallSites).toMatchObject([{ packageName: "hono", filePath: "src/app.ts", line: 3 }])
	expect(readerResult.packageManifests).toMatchObject([
		{ path: "package.json", requires: [{ packageName: "hono", line: 3 }] },
	])
	expect(readerResult.peakResidentBytes).toBeGreaterThan(0)
})

// a Go workspace of one module beside a Python job and a TypeScript file that ends inside an object
const freightFiles = new Map([
	["go.work", "go 1.23\n\nuse ./gateway\n"],
	["gateway/go.mod", "module example.com/freight/gateway\n\ngo 1.23\n\nrequire github.com/go-chi/chi/v5 v5.1.0\n"],
	[
		"gateway/main.go",
		'package main\n\nimport (\n\t"github.com/go-chi/chi/v5"\n\n\t"example.com/freight/gateway/store"\n)\n\nfunc main() {\n\trouter := chi.NewRouter()\n\tstore.Load(router)\n}\n',
	],
	["gateway/store/store.go", "package store\n\nfunc Load(router any) {}\n"],
	["jobs/worker.py", "def run():\n    return 1\n"],
	["src/broken.ts", "export function loadOrders() {\n\treturn eval(query)\n}\nconst unfinished = {\n"],
])

test("a mixed repository maps every language, and a file with a syntax error is still mapped and checked", () => {
	const readerResult = runSourceReaderBinary(freightFiles, "security")
	const filesByPath = new Map(readerResult.files.map((mapFile) => [mapFile.path, mapFile]))
	expect(readerResult.unreadPaths).toEqual([])

	// Go and TypeScript have symbols with ranges and resolved imports
	expect(filesByPath.get("gateway/main.go")).toMatchObject({
		language: "go",
		symbols: [{ name: "main", kind: "function", line: 9, endLine: 12 }],
		references: ["gateway/store/store.go"],
		unresolved: [],
	})
	expect(filesByPath.get("src/broken.ts")?.symbols).toMatchObject([
		{ name: "loadOrders", kind: "function", line: 1, endLine: 3 },
	])

	// check the Python range and the broken file's candidate
	expect(filesByPath.get("jobs/worker.py")).toMatchObject({
		language: "python",
		symbols: [{ name: "run", line: 1, endLine: 2, kind: "function" }],
	})
	expect(readerResult.candidates).toMatchObject([{ path: "src/broken.ts", line: 2, checkName: "dynamicCode" }])
})

test("a Go module's manifests and call sites match the contract", () => {
	const readerResult = runSourceReaderBinary(freightFiles, "upgrades")
	expect(readerResult.packageManifests).toMatchObject([
		{
			manifestKind: "goMod",
			path: "gateway/go.mod",
			modulePath: "example.com/freight/gateway",
			requires: [{ packageName: "github.com/go-chi/chi/v5", version: "v5.1.0", indirect: false, line: 5 }],
		},
		{ manifestKind: "goWork", path: "go.work" },
	])
	expect(readerResult.packageCallSites).toMatchObject([
		{
			ecosystem: "go",
			packageName: "github.com/go-chi/chi/v5",
			filePath: "gateway/main.go",
			api: "NewRouter",
			line: 10,
		},
	])
})

// a Cargo workspace whose api crate calls the store crate through the facade of the store crate's library root
const parcelFiles = new Map([
	["Cargo.toml", '[workspace]\nmembers = ["api", "store"]\nresolver = "2"\n'],
	[
		"api/Cargo.toml",
		'[package]\nname = "api"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\naxum = "0.7"\nstore = { path = "../store" }\n',
	],
	[
		"api/src/main.rs",
		"use axum::Router;\nuse store::find_parcel;\n\nfn main() {\n    let router = Router::new();\n    find_parcel(1);\n}\n",
	],
	["store/Cargo.toml", '[package]\nname = "store"\nversion = "0.1.0"\nedition = "2021"\n'],
	["store/src/lib.rs", "pub mod parcels;\npub use parcels::find_parcel;\n"],
	[
		"store/src/parcels.rs",
		"/// Finds a parcel by its id.\npub fn find_parcel(parcel_id: u32) -> u32 {\n    parcel_id\n}\n\npub struct Parcel;\n\nimpl Parcel {\n    pub fn new() -> Self {\n        Parcel\n    }\n}\n",
	],
])

test("a Cargo workspace's imports, calls, symbols, manifests and call sites match the contract", () => {
	const readerResult = runSourceReaderBinary(parcelFiles, "upgrades")
	const filesByPath = new Map(readerResult.files.map((mapFile) => [mapFile.path, mapFile]))
	expect(readerResult.unreadPaths).toEqual([])

	// expect the api crate to import the store crate's library root and to call the function by the name that the facade
	// exports
	expect(filesByPath.get("api/src/main.rs")).toMatchObject({
		language: "rust",
		references: ["store/src/lib.rs"],
		unresolved: [],
		resolvedPackages: ["axum", "store"],
		calls: [{ name: "find_parcel", path: "store/src/lib.rs", line: 6 }],
	})
	expect(filesByPath.get("store/src/lib.rs")?.references).toEqual(["store/src/parcels.rs"])

	// expect a function's range from its doc comment on. an impl block is a symbol, and its method names the block's type
	expect(filesByPath.get("store/src/parcels.rs")?.symbols).toEqual([
		{ name: "find_parcel", kind: "function", startLine: 1, line: 2, endLine: 4, exported: true },
		{ name: "Parcel", kind: "struct", line: 6, endLine: 6, exported: true },
		{ name: "Parcel", kind: "impl", line: 8, endLine: 12, exported: false },
		{ name: "new", kind: "method", container: "Parcel", line: 9, endLine: 11, exported: true },
	])

	// expect each manifest to name its workspace root. a package's manifest has its roots and its resolved dependency
	// rows
	expect(readerResult.packageManifests).toMatchObject([
		{ manifestKind: "cargo", path: "Cargo.toml", workspacePath: "Cargo.toml", rootPaths: [], requires: [] },
		{
			manifestKind: "cargo",
			path: "api/Cargo.toml",
			packageName: "api",
			workspacePath: "Cargo.toml",
			rootPaths: ["api/src/main.rs"],
			sourceFileCount: 1,
			hasLibrary: false,
			requires: [
				{
					dependencyKey: "axum",
					packageName: "axum",
					codeName: "axum",
					source: "cratesIo",
					requirement: "0.7",
					line: 7,
				},
				{ dependencyKey: "store", packageName: "store", codeName: "store", source: "path", line: 8 },
			],
		},
		{
			manifestKind: "cargo",
			path: "store/Cargo.toml",
			packageName: "store",
			rootPaths: ["store/src/lib.rs"],
			sourceFileCount: 2,
			hasLibrary: true,
		},
	])

	// only the crate from crates.io has a call site. the path dependency's code is in the selection
	expect(readerResult.packageCallSites).toEqual([
		{
			ecosystem: "cargo",
			packageName: "axum",
			filePath: "api/src/main.rs",
			symbolName: "Router",
			line: 5,
			api: "Router::new",
			callsOnLine: 1,
		},
	])
})

// a Maven module beside a Gradle build with a settings file, a version catalog and one project
const jvmFiles = new Map([
	[
		"pom.xml",
		// biome-ignore lint/suspicious/noTemplateCurlyInString: a Maven property, not an interpolation
		"<project>\n\t<groupId>com.acme</groupId>\n\t<artifactId>billing</artifactId>\n\t<version>1.0.0</version>\n\t<properties>\n\t\t<jackson.version>2.17.0</jackson.version>\n\t</properties>\n\t<dependencies>\n\t\t<dependency>\n\t\t\t<groupId>com.fasterxml.jackson.core</groupId>\n\t\t\t<artifactId>jackson-databind</artifactId>\n\t\t\t<version>${jackson.version}</version>\n\t\t</dependency>\n\t</dependencies>\n</project>\n",
	],
	[
		"src/main/java/com/acme/billing/InvoiceReader.java",
		"package com.acme.billing;\n\nimport com.fasterxml.jackson.databind.ObjectMapper;\n\npublic class InvoiceReader {\n\tpublic Object read(String text) throws Exception {\n\t\treturn new ObjectMapper().readTree(text);\n\t}\n}\n",
	],
	["shipping/settings.gradle.kts", 'rootProject.name = "shipping"\ninclude(":labels")\n'],
	[
		"shipping/gradle/libs.versions.toml",
		'[versions]\nokhttp = "4.12.0"\n\n[libraries]\nokhttp = { module = "com.squareup.okhttp3:okhttp", version.ref = "okhttp" }\n',
	],
	[
		"shipping/labels/build.gradle.kts",
		'plugins {\n\tkotlin("jvm") version "2.0.0"\n}\n\ndependencies {\n\timplementation(libs.okhttp)\n\timplementation("com.squareup.moshi:moshi:1.15.1")\n}\n',
	],
	[
		"shipping/labels/src/main/kotlin/com/acme/labels/LabelClient.kt",
		"package com.acme.labels\n\nimport okhttp3.OkHttpClient\n\nclass LabelClient {\n\tprivate val client = OkHttpClient()\n\n\tfun print(): Int = client.connectTimeoutMillis\n}\n",
	],
])

test("a Maven module's and a Gradle build's files and call sites match the contract", () => {
	const readerResult = runSourceReaderBinary(jvmFiles, "upgrades")
	expect(readerResult.unreadPaths).toEqual([])

	// expect each build file as its own kind of manifest
	const manifestsByPath = new Map(
		readerResult.packageManifests.map((packageManifest) => [packageManifest.path, packageManifest]),
	)
	expect(manifestsByPath.get("pom.xml")).toMatchObject({
		manifestKind: "mavenPom",
		groupId: "com.acme",
		artifactId: "billing",
		version: "1.0.0",
		properties: [{ name: "jackson.version", value: "2.17.0", line: 6 }],
	})
	expect(manifestsByPath.get("shipping/settings.gradle.kts")).toMatchObject({
		manifestKind: "gradleSettings",
		rootProjectName: "shipping",
		projects: [{ path: ":labels", line: 2 }],
	})
	expect(manifestsByPath.get("shipping/gradle/libs.versions.toml")).toMatchObject({
		manifestKind: "gradleVersionCatalog",
		versions: [{ name: "okhttp", version: "4.12.0", line: 2 }],
		libraries: [{ alias: "okhttp", groupId: "com.squareup.okhttp3", artifactId: "okhttp", versionRef: "okhttp" }],
	})
	expect(manifestsByPath.get("shipping/labels/build.gradle.kts")).toMatchObject({
		manifestKind: "gradleBuild",
		dependencies: [
			{ configuration: "implementation", catalogAccessor: "okhttp", line: 6 },
			{
				configuration: "implementation",
				coordinate: { groupId: "com.squareup.moshi", artifactId: "moshi", version: "1.15.1" },
				line: 7,
			},
		],
		plugins: [{ id: "org.jetbrains.kotlin.jvm", version: "2.0.0", line: 2 }],
	})

	// expect symbols with ranges from a Java and a Kotlin file, and a use of its package for a class of a package
	const filesByPath = new Map(readerResult.files.map((mapFile) => [mapFile.path, mapFile]))
	expect(filesByPath.get("src/main/java/com/acme/billing/InvoiceReader.java")).toMatchObject({
		language: "java",
		symbols: [
			{ name: "InvoiceReader", kind: "class", line: 5, endLine: 9, exported: true },
			{ name: "read", kind: "method", container: "InvoiceReader", line: 6, endLine: 8 },
		],
	})
	expect(filesByPath.get("shipping/labels/src/main/kotlin/com/acme/labels/LabelClient.kt")?.language).toBe("kotlin")
	const kotlinUse = { ecosystem: "maven" as const, packageName: "okhttp3.OkHttpClient", symbolName: "OkHttpClient" }
	const javaUse = {
		ecosystem: "maven" as const,
		packageName: "com.fasterxml.jackson.databind.ObjectMapper",
		symbolName: "ObjectMapper",
	}
	expect(readerResult.packageCallSites.map(({ filePath, ...packageCallSite }) => packageCallSite)).toEqual([
		{ ...kotlinUse, api: "OkHttpClient", line: 6, callsOnLine: 1 },
		{ ...kotlinUse, api: "connectTimeoutMillis", line: 8, callsOnLine: 1 },
		{ ...javaUse, api: "ObjectMapper", line: 7, callsOnLine: 2 },
		{ ...javaUse, api: "readTree", line: 7, callsOnLine: 2 },
	])
})

// a Composer project with a class that calls a package's client and a function of its own
const recipeFiles = new Map([
	[
		"composer.json",
		'{\n\t"name": "acme/recipes",\n\t"require": {\n\t\t"php": "^8.2",\n\t\t"guzzlehttp/guzzle": "^7.8"\n\t},\n\t"require-dev": { "phpunit/phpunit": "^11" },\n\t"autoload": { "psr-4": { "App\\\\": "src/" }, "files": ["src/prices.php"] },\n\t"config": { "platform": { "php": "8.3.4" } }\n}\n',
	],
	["src/prices.php", "<?php\nnamespace App;\n\nfunction to_cents(string $price): int {\n\treturn (int) $price;\n}\n"],
	[
		"src/PriceReader.php",
		"<?php\nnamespace App;\n\nuse GuzzleHttp\\Client;\n\nfinal class PriceReader {\n\tpublic function read(Client $client): int {\n\t\treturn to_cents($client->get('/price')->getBody());\n\t}\n}\n",
	],
])

test("a Composer project's imports, calls, symbols, requirements and call sites match the contract", () => {
	// read a Ruby script beside it as lines
	const rubyText = "def totals(prices)\n  prices.sum\nend\n"
	const readerResult = runSourceReaderBinary(new Map([...recipeFiles, ["bin/totals.rb", rubyText]]), "upgrades")
	expect(readerResult.unreadPaths).toEqual([])
	expect(readerResult.files.find((mapFile) => mapFile.path === "bin/totals.rb")).toMatchObject({
		language: "ruby",
		hash: new Bun.CryptoHasher("sha256").update(rubyText).digest("hex"),
		bytes: rubyText.length,
		lines: 4,
		calls: [],
	})
	expect(readerResult.files.find((mapFile) => mapFile.path === "src/PriceReader.php")).toMatchObject({
		language: "php",
		references: ["src/prices.php"],
		symbols: [
			{ name: "PriceReader", kind: "class", line: 6, endLine: 10, exported: true },
			{ name: "read", kind: "method", container: "PriceReader", line: 7, endLine: 9 },
		],
		calls: [{ name: "to_cents", path: "src/prices.php", line: 8 }],
	})

	// expect a use to name the class in full, because the lock and not the reader knows its package. the line has two
	// other calls
	expect(readerResult.packageCallSites).toEqual([
		{
			ecosystem: "composer",
			packageName: "GuzzleHttp\\Client",
			filePath: "src/PriceReader.php",
			symbolName: "Client",
			line: 8,
			api: "get",
			callsOnLine: 3,
		},
	])
	expect(readerResult.packageManifests).toEqual([
		{
			manifestKind: "composer",
			path: "composer.json",
			packageName: "acme/recipes",
			platformPhpVersion: "8.3.4",
			hasRepositories: false,
			hasTestScript: false,
			requires: [
				{ packageName: "php", versionConstraint: "^8.2", group: "require", line: 4 },
				{ packageName: "guzzlehttp/guzzle", versionConstraint: "^7.8", group: "require", line: 5 },
				{ packageName: "phpunit/phpunit", versionConstraint: "^11", group: "require-dev", line: 7 },
			],
		},
	])
})

// run the binary and check its real output against the contract
function runSourceReaderBinary(snapshotFiles: Map<string, string>, inspectionKind: InspectionKind): SourceReaderResult {
	return sourceReaderResult.parse(runSourceReader(snapshotFiles, inspectionKind))
}

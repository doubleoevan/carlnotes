// the source reader contract tests. a request and a result parse, and anything outside a closed list is refused
import { describe, expect, test } from "bun:test"
import { isSyntaxLanguage, SOURCE_READER_RULES_VERSION, sourceReaderRequest, sourceReaderResult } from "./sourceReader"

// one request as the worker writes it
const READER_REQUEST = {
	version: 1,
	rulesVersion: SOURCE_READER_RULES_VERSION,
	inspectionKind: "quality",
	snapshotPath: "-",
	paths: ["apps/api/index.ts", "go.mod"],
	limits: { timeMs: 90000, memoryBytes: 805306368, threads: 2 },
}

// one result as the source reader writes it
const READER_RESULT = {
	version: 1,
	rulesVersion: SOURCE_READER_RULES_VERSION,
	files: [
		{
			path: "src/orders/service.ts",
			hash: "0".repeat(64),
			bytes: 4210,
			lines: 131,
			language: "typescript",
			symbols: [
				{ name: "listOrders", kind: "method", container: "OrderService", line: 38, endLine: 64, exported: false },
			],
			references: ["src/orders/store.ts"],
			unresolved: [],
			resolvedPackages: ["hono"],
			calls: [{ name: "findOrders", path: "src/orders/store.ts", line: 51 }],
			routes: [12],
			jobs: [],
			queries: [51],
		},
	],
	candidates: [{ subject: "databaseQueries", path: "src/orders/service.ts", line: 51, checkName: "loopQuery" }],
	packageCallSites: [
		{
			ecosystem: "npm",
			packageName: "hono",
			filePath: "src/app.ts",
			symbolName: "Hono",
			line: 3,
			api: "Hono",
			callsOnLine: 1,
		},
	],
	incompletePackages: [{ ecosystem: "npm", packageName: "sharp", filePath: "src/app.ts" }],
	packageManifests: [
		{
			manifestKind: "goMod",
			path: "go.mod",
			modulePath: "example.com/freight",
			requires: [{ packageName: "github.com/go-chi/chi/v5", version: "v5.1.0", indirect: false, line: 7 }],
			replaces: [],
		},
		{
			manifestKind: "composer",
			path: "shop/composer.json",
			packageName: "acme/shop",
			platformPhpVersion: "8.2.12",
			hasRepositories: false,
			hasTestScript: true,
			requires: [{ packageName: "guzzlehttp/guzzle", versionConstraint: "^7.8", group: "require", line: 9 }],
		},
		{
			manifestKind: "bundler",
			path: "fleet/Gemfile",
			rubyRequirements: ["3.4.0"],
			rubyVersionPath: "fleet/.ruby-version",
			evaluatedPaths: [],
			hasUnreadGems: false,
			requires: [
				{
					gemName: "acme-rates",
					versionRequirements: ["~> 2.1"],
					groups: ["test"],
					source: "folder",
					isConditional: false,
					line: 4,
				},
			],
		},
	],
	unreadPaths: [{ path: "src/generated/huge.ts", reason: "parseTimeLimit" }],
	peakResidentBytes: 61341696,
}

describe("the source reader's contract", () => {
	test("accepts a request and a result", () => {
		expect(sourceReaderRequest.parse(READER_REQUEST)).toEqual(READER_REQUEST as never)
		const splitRequest = { ...READER_REQUEST, declarationPaths: ["src/Visits.cs"] }
		expect(sourceReaderRequest.parse(splitRequest)).toEqual(splitRequest as never)
		expect(sourceReaderResult.parse(READER_RESULT)).toEqual(READER_RESULT as never)
	})

	test("accepts a C# file and a use of a NuGet package", () => {
		const [sourceReaderFile] = READER_RESULT.files
		const [packageCallSite] = READER_RESULT.packageCallSites
		const csharpResult = {
			...READER_RESULT,
			files: [{ ...sourceReaderFile, path: "src/Visits.cs", language: "csharp" }],
			packageCallSites: [{ ...packageCallSite, ecosystem: "nuget", packageName: "Serilog", api: "Serilog.Log" }],
		}
		expect(sourceReaderResult.parse(csharpResult)).toEqual(csharpResult as never)
		expect(isSyntaxLanguage("csharp")).toBe(true)
	})

	test("accepts a Ruby file and a use of a gem", () => {
		const [sourceReaderFile] = READER_RESULT.files
		const [packageCallSite] = READER_RESULT.packageCallSites
		const rubyUse = {
			ecosystem: "rubygems",
			packageName: "kt-paperclip paperclip",
			symbolName: "Paperclip::Attachment",
			api: "Paperclip::Attachment.new",
		}
		const rubyResult = {
			...READER_RESULT,
			files: [{ ...sourceReaderFile, path: "app/services/uploader.rb", language: "ruby" }],
			packageCallSites: [{ ...packageCallSite, ...rubyUse }],
		}
		expect(sourceReaderResult.parse(rubyResult)).toEqual(rubyResult as never)
		expect(isSyntaxLanguage("ruby")).toBe(true)
	})

	test("refuses an unknown symbol kind, unread reason and field", () => {
		// change one value outside its closed list at a time
		const [sourceReaderFile] = READER_RESULT.files
		const unknownSymbol = { name: "run", kind: "macro", line: 1, endLine: 2, exported: false }
		const invalidResults = [
			{ ...READER_RESULT, files: [{ ...sourceReaderFile, symbols: [unknownSymbol] }] },
			{ ...READER_RESULT, unreadPaths: [{ path: "src/index.ts", reason: "tooLarge" }] },
			{ ...READER_RESULT, sourceText: "const value = 1" },
			{ ...READER_RESULT, version: 2 },
		]
		for (const invalidResult of invalidResults) {
			expect(sourceReaderResult.safeParse(invalidResult).success).toBe(false)
		}
	})

	test("accepts a .NET build file and a solution and refuses an unknown item", () => {
		// one sample of each kind as the source reader writes it
		const packageItem = { itemKind: "packageReference", action: "include", packageName: "Serilog", line: 12 }
		const buildFile = {
			manifestKind: "dotnetBuildFile",
			path: "src/Clinic.Api/Clinic.Api.csproj",
			sdk: "Microsoft.NET.Sdk.Web",
			properties: [
				{ name: "TargetFramework", value: "net10.0", line: 4 },
				{ name: "SerilogVersion", value: "4.3.0", condition: "'$(SerilogVersion)' == ''", line: 5 },
			],
			packages: [
				{ ...packageItem, version: "$(SerilogVersion)" },
				{ ...packageItem, versionOverride: "4.2.0", privateAssets: "all", condition: "" },
				{ ...packageItem, itemKind: "packageVersion", action: "update", version: "4.3.0" },
				{ ...packageItem, itemKind: "globalPackageReference", action: "remove" },
			],
			buildFileParts: [
				{ path: "src/Directory.Build.props", lastLine: 2 },
				{ path: "Directory.Build.props" },
				{ path: "src/Directory.Build.props", firstLine: 3 },
				{ path: "src/Clinic.Api/Clinic.Api.csproj" },
			],
			projectPaths: ["src/Clinic.Data/Clinic.Data.csproj"],
		}
		const solutionFile = {
			manifestKind: "dotnetSolution",
			path: "Clinic.slnx",
			projectPaths: ["src/Clinic.Api/Clinic.Api.csproj"],
		}
		const buildFileResult = { ...READER_RESULT, packageManifests: [buildFile, solutionFile] }
		expect(sourceReaderResult.parse(buildFileResult)).toEqual(buildFileResult as never)

		// refuse an item kind and an action outside their lists
		for (const unknownValue of [{ itemKind: "packageDownload" }, { action: "exclude" }]) {
			const unknownFile = { ...buildFile, packages: [{ ...packageItem, ...unknownValue }] }
			const invalidResult = { ...READER_RESULT, packageManifests: [unknownFile] }
			expect(sourceReaderResult.safeParse(invalidResult).success).toBe(false)
		}
	})

	test("accepts each Maven and Gradle build file kind and refuses an unknown kind", () => {
		// one sample of each kind as the source reader writes it
		const dependency = { groupId: "com.fasterxml.jackson.core", artifactId: "jackson-databind", line: 31 }
		const buildFileManifests = [
			{
				manifestKind: "mavenPom",
				path: "api/pom.xml",
				artifactId: "api",
				parent: {
					groupId: "com.acme",
					artifactId: "orders",
					// biome-ignore lint/suspicious/noTemplateCurlyInString: a Maven property, not an interpolation
					version: "${revision}",
					relativePath: "../pom.xml",
					line: 6,
				},
				modules: [],
				properties: [{ name: "jackson-bom.version", value: "2.19.0", line: 14 }],
				dependencies: [{ ...dependency, scope: "compile" }],
				// biome-ignore lint/suspicious/noTemplateCurlyInString: a Maven property, not an interpolation
				managedDependencies: [{ ...dependency, version: "${jackson.version}", type: "pom", scope: "import" }],
			},
			{
				manifestKind: "gradleBuild",
				path: "worker/build.gradle.kts",
				dependencies: [
					{ configuration: "implementation", line: 12, coordinate: { ...dependency, line: undefined } },
					{ configuration: "implementation", line: 13, projectPath: ":api" },
					{ configuration: "implementation", line: 14, platform: "platform", isSpringBootBom: true },
					{ configuration: "api", line: 15, catalogAccessor: "jackson.databind", appliesTo: "subprojects" },
				],
				unreadableDependencies: [{ configuration: "implementation", line: 16 }],
				managedDependencies: [
					{
						source: "constraint",
						configuration: "implementation",
						coordinate: { ...dependency, line: undefined },
						line: 18,
					},
					{ source: "dependencyManagement", catalogAccessor: "slf4j", appliesTo: "allprojects", line: 19 },
				],
				plugins: [
					{ id: "org.springframework.boot", version: "3.5.0", line: 2 },
					{ id: "io.spring.dependency-management", appliesTo: "subprojects", line: 3 },
				],
				constants: [{ name: "jacksonVersion", value: "2.19.0", line: 5 }],
				bomImports: [
					{
						coordinate: "org.springframework.cloud:spring-cloud-dependencies:2025.0.0",
						appliesTo: "subprojects",
						line: 20,
					},
				],
				bomProperties: [{ name: "jackson-bom.version", value: "2.19.1", line: 21 }],
				javaRelease: { value: "21", source: "javaToolchain", line: 8 },
			},
			{
				manifestKind: "gradleSettings",
				path: "settings.gradle.kts",
				rootProjectName: "order-fulfillment",
				projects: [
					{ path: ":api", line: 2 },
					{ path: ":worker", folder: "services/worker", line: 3 },
				],
			},
			{
				manifestKind: "gradleVersionCatalog",
				path: "gradle/libs.versions.toml",
				versions: [{ name: "jackson", version: "2.19.0", line: 2 }],
				libraries: [{ alias: "jackson-databind", ...dependency, versionRef: "jackson", line: 5 }],
				bundles: [{ alias: "json", libraries: ["jackson-databind"], line: 8 }],
				plugins: [{ alias: "spring-boot", id: "org.springframework.boot", version: "3.5.0", line: 11 }],
			},
		]
		const buildFileResult = { ...READER_RESULT, packageManifests: JSON.parse(JSON.stringify(buildFileManifests)) }
		expect(sourceReaderResult.parse(buildFileResult).packageManifests).toHaveLength(4)

		// refuse a kind outside the list and a field that a kind does not have
		const unknownManifests = [
			{ manifestKind: "cargoToml", path: "Cargo.toml" },
			{ ...buildFileResult.packageManifests[2], dependencies: [] },
		]
		for (const unknownManifest of unknownManifests) {
			const invalidResult = { ...READER_RESULT, packageManifests: [unknownManifest] }
			expect(sourceReaderResult.safeParse(invalidResult).success).toBe(false)
		}
	})

	test("refuses a request with no limits or an unknown inspection kind", () => {
		expect(sourceReaderRequest.safeParse({ ...READER_REQUEST, limits: undefined }).success).toBe(false)
		expect(sourceReaderRequest.safeParse({ ...READER_REQUEST, inspectionKind: "style" }).success).toBe(false)
	})
})

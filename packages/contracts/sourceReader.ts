// the source reader's contract: the request, the result and the version of the static check rules.
// the crate in crates/source-reader writes the same shapes
import { z } from "zod"
import { inspectionKinds } from "./enums"
import { inspectionSubjects, performanceControlSubjects } from "./inspectionKinds"
import { packageEcosystems } from "./inspectionPackageChanges"

// the version of the static check rules that the source reader embeds
export const SOURCE_READER_RULES_VERSION = 7

// the exit codes that say why the source reader ended with no result. any other exit is a crash
export const SOURCE_READER_EXIT_CODES = { invalidRequest: 2, timeLimit: 3, memoryLimit: 4 } as const

// what a declared symbol is in every language
const sourceReaderSymbolKinds = [
	"function",
	"method",
	"class",
	"interface",
	"type",
	"enum",
	"variable",
	"struct",
	"trait",
	"impl",
] as const

// the languages that the source reader parses. any other language is named by its extension and read as lines
export const SYNTAX_LANGUAGES: readonly string[] = [
	"typescript",
	"tsx",
	"javascript",
	"go",
	"python",
	"rust",
	"java",
	"kotlin",
	"php",
	"csharp",
	"vue",
	"svelte",
]

// where a Cargo dependency comes from. a workspace dependency that the workspace root does not declare is unresolved
const cargoDependencySources = ["cratesIo", "path", "git", "registry", "unresolved"] as const

// why one file has no entry while the rest of the run continues
const sourceReaderUnreadReasons = ["parseTimeLimit", "parseFailure", "invalidText", "truncatedStream"] as const

// a 1-based line number
const lineNumber = z.int().min(1)

// the files are read front to back from the snapshot path, where "-" is the rest of standard input after the request,
// and imports resolve against every selected path
export const sourceReaderRequest = z.strictObject({
	version: z.literal(1),
	rulesVersion: z.int().min(1),
	inspectionKind: z.enum(inspectionKinds),
	snapshotPath: z.string().min(1),
	paths: z.array(z.string()),
	// the C# files of the stream that the result does not name. the source reader takes only what they declare. a batch of
	// a split read sends them, and a whole read never does
	declarationPaths: z.array(z.string()).optional(),
	limits: z.strictObject({
		timeMs: z.int().min(1),
		memoryBytes: z.int().min(1),
		threads: z.int().min(1).max(16),
	}),
})
export type SourceReaderRequest = z.infer<typeof sourceReaderRequest>

// a declaration from startLine to endLine. startLine is absent if no comment or decorator leads the declaration
const sourceReaderSymbol = z.strictObject({
	name: z.string(),
	kind: z.enum(sourceReaderSymbolKinds),
	container: z.string().optional(),
	startLine: lineNumber.optional(),
	line: lineNumber,
	endLine: lineNumber,
	exported: z.boolean(),
})

// a call to a symbol that another selected file declares
const sourceReaderCall = z.strictObject({ name: z.string(), path: z.string(), line: lineNumber })

// one read file's repository map entry before its callers are known
const sourceReaderFile = z.strictObject({
	path: z.string(),
	hash: z.string().regex(/^[a-f0-9]{64}$/),
	bytes: z.int().min(0),
	lines: z.int().min(1),
	language: z.string().min(1),
	// what the file declares, imports and calls
	symbols: z.array(sourceReaderSymbol),
	references: z.array(z.string()),
	unresolved: z.array(z.string()),
	resolvedPackages: z.array(z.string()).optional(),
	// a Rust file that names a crate which no declaration accounts for, or that includes build script output
	hasUnknownPackageUse: z.boolean().optional(),
	calls: z.array(sourceReaderCall),
	// Match producers and handlers in the current snapshot only.
	jobHandlers: z
		.array(z.strictObject({ path: z.string(), key: z.string().regex(/^[a-f0-9]{64}$/), exclusive: z.boolean() }))
		.optional(),
	submittedJobs: z.array(z.string().regex(/^[a-f0-9]{64}$/)).optional(),
	// the lines of the file's signals and what the file's settings control
	routes: z.array(lineNumber),
	jobs: z.array(lineNumber),
	queries: z.array(lineNumber),
	watchedQueues: z.array(z.string()).optional(),
	performanceControls: z.array(z.enum(performanceControlSubjects)).optional(),
})
export type SourceReaderFile = z.infer<typeof sourceReaderFile>

// a line that a rule found and what the rule saw
const sourceReaderCandidate = z.strictObject({
	subject: z.enum(inspectionSubjects),
	path: z.string(),
	line: lineNumber,
	checkName: z.string().min(1),
	checkObservation: z.string().optional(),
	// the first query of the method that a call in a loop runs
	queryPath: z.string().optional(),
	queryLine: lineNumber.optional(),
	// the value of a Security check comes straight from a request
	hasRequestData: z.boolean().optional(),
})
export type SourceReaderCandidate = z.infer<typeof sourceReaderCandidate>

// one use of an imported package and how many calls share the use's line
const sourceReaderPackageCallSite = z.strictObject({
	ecosystem: z.enum(packageEcosystems),
	// the package as the code imports it. a use in Java, Kotlin or PHP code has the full name of its class or function, and
	// a use in C# code has every NuGet package that ships the used name, in lower case with a space between two
	packageName: z.string().min(1),
	subpath: z.string().optional(),
	filePath: z.string(),
	symbolName: z.string(),
	line: lineNumber,
	api: z.string(),
	simpleFetch: z.boolean().optional(),
	callsOnLine: z.int().min(1),
	// Restore repeated calls at their original position within this file.
	additionalLines: z.array(z.tuple([z.int().nonnegative(), lineNumber])).optional(),
})
export type SourceReaderPackageCallSite = z.infer<typeof sourceReaderPackageCallSite>

// a build file of .NET as written: a project file, a file that projects import or a packages.config. no property is
// resolved and no condition is evaluated. a row holds its condition with those of the elements around it, and an empty
// condition is one that the reader could not return
const dotnetBuildFile = z.strictObject({
	manifestKind: z.literal("dotnetBuildFile"),
	path: z.string(),
	sdk: z.string().optional(),
	properties: z.array(
		z.strictObject({
			name: z.string(),
			value: z.string(),
			condition: z.string().optional(),
			line: lineNumber,
		}),
	),
	packages: z.array(
		z.strictObject({
			itemKind: z.enum(["packageReference", "globalPackageReference", "packageVersion"]),
			action: z.enum(["include", "update", "remove"]),
			packageName: z.string(),
			// a version as written. it can hold a property such as $(SerilogVersion). a version that a condition of its own
			// can leave out is an empty text
			version: z.string().optional(),
			versionOverride: z.string().optional(),
			privateAssets: z.string().optional(),
			condition: z.string().optional(),
			line: lineNumber,
		}),
	),
	// the line at which the rows end too early, because the XML is broken there or a list is full
	firstUnreadLine: lineNumber.optional(),
	// the lines of the selected build files that count for a project in the order in which the build reads them, the
	// project's own lines among them. an import splits a file in two parts
	buildFileParts: z.array(
		z.strictObject({ path: z.string(), firstLine: lineNumber.optional(), lastLine: lineNumber.optional() }),
	),
	// the project files that the project references. both lists are empty for a file that is no project
	projectPaths: z.array(z.string()),
})
export type DotnetBuildFile = z.infer<typeof dotnetBuildFile>

// a Maven coordinate as a build file writes it. a version can hold a property such as ${jackson.version}
const mavenDependency = z.strictObject({
	groupId: z.string(),
	artifactId: z.string(),
	version: z.string().optional(),
	scope: z.string().optional(),
	type: z.string().optional(),
	classifier: z.string().optional(),
	isOptional: z.boolean().optional(),
	line: lineNumber,
})

// a pom.xml as written. nothing is inherited, interpolated or imported yet
const mavenPom = z.strictObject({
	manifestKind: z.literal("mavenPom"),
	path: z.string(),
	groupId: z.string().optional(),
	artifactId: z.string().optional(),
	version: z.string().optional(),
	packaging: z.string().optional(),
	parent: z
		.strictObject({
			groupId: z.string(),
			artifactId: z.string(),
			version: z.string().optional(),
			relativePath: z.string().optional(),
			line: lineNumber,
		})
		.optional(),
	modules: z.array(z.string()),
	properties: z.array(z.strictObject({ name: z.string(), value: z.string(), line: lineNumber })),
	dependencies: z.array(mavenDependency),
	managedDependencies: z.array(mavenDependency),
	// where a published POM says its artifact moved and where its source lives
	relocation: z
		.strictObject({
			groupId: z.string().optional(),
			artifactId: z.string().optional(),
			version: z.string().optional(),
		})
		.optional(),
	sourceRepository: z
		.strictObject({ url: z.string().optional(), connection: z.string().optional(), tag: z.string().optional() })
		.optional(),
})
export type MavenPom = z.infer<typeof mavenPom>

// a Gradle coordinate as a build file writes it
const gradleCoordinate = z.strictObject({
	groupId: z.string(),
	artifactId: z.string(),
	version: z.string().optional(),
})

// the block that gives a row to several projects. a row with no such block belongs to the file's own project
const gradleProjectGroup = z.enum(["allprojects", "subprojects"])

// one dependency line of a Gradle build file. exactly one of coordinate, projectPath, catalogAccessor and
// isSpringBootBom says what the line names
const gradleDependency = z.strictObject({
	configuration: z.string(),
	line: lineNumber,
	platform: z.enum(["platform", "enforcedPlatform"]).optional(),
	coordinate: gradleCoordinate.optional(),
	projectPath: z.string().optional(),
	catalogAccessor: z.string().optional(),
	isSpringBootBom: z.boolean().optional(),
	appliesTo: gradleProjectGroup.optional(),
})

// a build.gradle or build.gradle.kts as written. both files give the same rows for the same declarations
const gradleBuild = z.strictObject({
	manifestKind: z.literal("gradleBuild"),
	path: z.string(),
	dependencies: z.array(gradleDependency),
	// a dependency whose coordinate is computed, so no row can name it
	unreadableDependencies: z.array(z.strictObject({ configuration: z.string(), line: lineNumber })),
	// the versions set for dependencies that name none, by a constraints block or by the dependency management plugin
	managedDependencies: z.array(
		z.strictObject({
			source: z.enum(["constraint", "dependencyManagement"]),
			// the configuration that a constraint is on
			configuration: z.string().optional(),
			coordinate: gradleCoordinate.optional(),
			catalogAccessor: z.string().optional(),
			appliesTo: gradleProjectGroup.optional(),
			line: lineNumber,
		}),
	),
	plugins: z.array(
		z.strictObject({
			id: z.string().optional(),
			catalogAccessor: z.string().optional(),
			version: z.string().optional(),
			appliesTo: gradleProjectGroup.optional(),
			line: lineNumber,
		}),
	),
	constants: z.array(z.strictObject({ name: z.string(), value: z.string(), line: lineNumber })),
	// the BOMs that the io.spring.dependency-management plugin imports, in order, and the properties set for them
	bomImports: z.array(
		z.strictObject({
			coordinate: z.string().optional(),
			catalogAccessor: z.string().optional(),
			isSpringBootBom: z.boolean().optional(),
			appliesTo: gradleProjectGroup.optional(),
			line: lineNumber,
		}),
	),
	bomProperties: z.array(z.strictObject({ name: z.string(), value: z.string(), line: lineNumber })),
	javaRelease: z
		.strictObject({
			value: z.string(),
			source: z.enum(["javaToolchain", "kotlinToolchain", "sourceCompatibility"]),
			line: lineNumber,
		})
		.optional(),
})
export type GradleBuild = z.infer<typeof gradleBuild>

// a version of a Gradle version catalog entry. it is a literal or names an entry of [versions]
const catalogVersion = { version: z.string().optional(), versionRef: z.string().optional() }

// a manifest's dependencies with their lines. the shape depends on the kind of file that the manifest was read from
const sourceReaderPackageManifest = z.discriminatedUnion("manifestKind", [
	z.strictObject({
		manifestKind: z.literal("python"),
		path: z.string(),
		requires: z.array(z.strictObject({ packageName: z.string(), group: z.string(), line: lineNumber })),
	}),
	z.strictObject({
		manifestKind: z.literal("packageJson"),
		path: z.string(),
		requires: z.array(z.strictObject({ packageName: z.string(), group: z.string(), line: lineNumber })),
	}),
	z.strictObject({
		manifestKind: z.literal("goMod"),
		path: z.string(),
		modulePath: z.string().optional(),
		goVersion: z.string().optional(),
		toolchain: z.string().optional(),
		requires: z.array(
			z.strictObject({ packageName: z.string(), version: z.string(), indirect: z.boolean(), line: lineNumber }),
		),
		replaces: z.array(
			z.strictObject({
				packageName: z.string(),
				version: z.string().optional(),
				replacement: z.string(),
				replacementVersion: z.string().optional(),
				line: lineNumber,
			}),
		),
	}),
	z.strictObject({
		manifestKind: z.literal("goWork"),
		path: z.string(),
		goVersion: z.string().optional(),
		toolchain: z.string().optional(),
		uses: z.array(z.string()),
	}),
	// a Cargo.toml with every dependency resolved through the workspace root. a virtual workspace root names no package
	z.strictObject({
		manifestKind: z.literal("cargo"),
		path: z.string(),
		packageName: z.string().optional(),
		// the manifest of the workspace root that the package belongs to, which the lock sits beside
		workspacePath: z.string().optional(),
		rustVersion: z.string().optional(),
		// the selected files that the package's targets start from
		rootPaths: z.array(z.string()),
		// how many selected Rust files the package owns. a map that holds fewer shows the package in part
		sourceFileCount: z.int().min(0),
		hasLibrary: z.boolean(),
		isPublishable: z.boolean(),
		// the crates that a patch or replace table of this manifest takes from another source
		patchedPackageNames: z.array(z.string()),
		requires: z.array(
			z.strictObject({
				// the key in the manifest's table, the crate's name on its registry and the name that code uses
				dependencyKey: z.string(),
				packageName: z.string(),
				codeName: z.string(),
				source: z.enum(cargoDependencySources),
				requirement: z.string().optional(),
				group: z.string(),
				line: lineNumber,
				// the line in the workspace root's manifest that an inherited dependency is declared on
				workspaceLine: lineNumber.optional(),
				isOptional: z.boolean(),
				// whether the declaration or a features table names features of the dependency
				hasFeatures: z.boolean(),
			}),
		),
	}),
	// a composer.json as written. its requirements for PHP and for extensions are rows too
	z.strictObject({
		manifestKind: z.literal("composer"),
		path: z.string(),
		packageName: z.string().optional(),
		// the PHP version that the file tells Composer to choose releases for
		platformPhpVersion: z.string().optional(),
		// whether the file lists repositories. Packagist is then not the only source of a package
		hasRepositories: z.boolean(),
		hasTestScript: z.boolean(),
		requires: z.array(
			z.strictObject({
				packageName: z.string(),
				versionConstraint: z.string(),
				group: z.enum(["require", "require-dev"]),
				line: lineNumber,
			}),
		),
	}),
	dotnetBuildFile,
	// a .sln or .slnx with the paths of its project files
	z.strictObject({
		manifestKind: z.literal("dotnetSolution"),
		path: z.string(),
		projectPaths: z.array(z.string()),
	}),
	mavenPom,
	gradleBuild,
	// a settings.gradle or settings.gradle.kts with each included project's path, and its folder if the file sets one
	z.strictObject({
		manifestKind: z.literal("gradleSettings"),
		path: z.string(),
		rootProjectName: z.string().optional(),
		projects: z.array(z.strictObject({ path: z.string(), folder: z.string().optional(), line: lineNumber })),
	}),
	// a gradle/libs.versions.toml
	z.strictObject({
		manifestKind: z.literal("gradleVersionCatalog"),
		path: z.string(),
		versions: z.array(z.strictObject({ name: z.string(), version: z.string(), line: lineNumber })),
		libraries: z.array(
			z.strictObject({
				alias: z.string(),
				groupId: z.string(),
				artifactId: z.string(),
				...catalogVersion,
				line: lineNumber,
			}),
		),
		bundles: z.array(z.strictObject({ alias: z.string(), libraries: z.array(z.string()), line: lineNumber })),
		plugins: z.array(z.strictObject({ alias: z.string(), id: z.string(), ...catalogVersion, line: lineNumber })),
	}),
])
export type SourceReaderPackageManifest = z.infer<typeof sourceReaderPackageManifest>

// everything one run found
export const sourceReaderResult = z.strictObject({
	version: z.literal(1),
	rulesVersion: z.int().min(1),
	files: z.array(sourceReaderFile),
	candidates: z.array(sourceReaderCandidate),
	packageCallSites: z.array(sourceReaderPackageCallSite),
	// a package that a file loads in a way that no call site can show
	incompletePackages: z.array(
		z.strictObject({ ecosystem: z.enum(packageEcosystems), packageName: z.string(), filePath: z.string() }),
	),
	packageManifests: z.array(sourceReaderPackageManifest),
	unreadPaths: z.array(z.strictObject({ path: z.string(), reason: z.enum(sourceReaderUnreadReasons) })),
	// the highest resident memory of the source reader's own process
	peakResidentBytes: z.int().min(0),
})
export type SourceReaderResult = z.infer<typeof sourceReaderResult>

/**
 * Checks whether the source reader reads a language as syntax. A file read as syntax has symbols with exact lines.
 */
export function isSyntaxLanguage(language: string): boolean {
	return SYNTAX_LANGUAGES.includes(language)
}

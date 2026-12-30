// the package manifests in the source reader's result: what each build file declares, as the file writes it
import { z } from "zod"

// a 1-based line number
export const lineNumber = z.int().min(1)

// where a Cargo dependency comes from. a workspace dependency that the workspace root does not declare is unresolved
const cargoDependencySources = ["cratesIo", "path", "git", "registry", "unresolved"] as const

// where Bundler takes a gem from. a gem is of unknown source if its file names several servers or none
const gemSources = ["rubyGems", "otherServer", "git", "folder", "unknown"] as const
export type GemSource = (typeof gemSources)[number]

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
// Preserve the origin separately from the release requirement. Only a repository can supply release tags.
const swiftSource = z.union([
	z.strictObject({ repository: z.string() }),
	z.strictObject({ folder: z.string() }),
	z.strictObject({ registry: z.string() }),
])
const swiftRequirement = z.union([
	z.strictObject({ upToNextMajor: z.string() }),
	z.strictObject({ upToNextMinor: z.string() }),
	z.strictObject({ exact: z.string() }),
	z.strictObject({ range: z.tuple([z.string(), z.string(), z.boolean()]) }),
	z.strictObject({ branch: z.string() }),
	z.strictObject({ revision: z.string() }),
	z.literal("unknown"),
])
// Keep only data from the bounded project readers.
const swiftDependency = z.strictObject({ source: swiftSource, requirement: swiftRequirement, line: lineNumber })
const swiftNames = z.array(z.string())
const swiftManifest = z.strictObject({
	manifestKind: z.literal("swift"),
	path: z.string(),
	package: z.strictObject({
		toolsVersion: z.string().nullable(),
		name: z.string().nullable(),
		hasUnknownParts: z.boolean(),
		dependencies: z.array(swiftDependency.extend({ name: z.string().nullable() })),
		products: z.array(z.strictObject({ name: z.string(), kind: z.string(), targets: swiftNames })),
		targets: z.array(
			z.strictObject({
				name: z.string(),
				kind: z.string(),
				path: z.string().nullable(),
				sources: swiftNames,
				exclude: swiftNames,
				dependencies: z.array(z.strictObject({ name: z.string(), package: z.string().nullable() })),
			}),
		),
	}),
})
// Retain all memberships, including exceptions to synchronized folders.
const xcodeManifest = z.strictObject({
	manifestKind: z.literal("xcode"),
	path: z.string(),
	project: z.strictObject({
		packages: z.array(swiftDependency),
		targets: z.array(
			z.strictObject({
				name: z.string(),
				moduleNames: swiftNames,
				productType: z.string().nullable(),
				swiftFiles: swiftNames,
				sourceFolders: z.array(z.strictObject({ path: z.string(), excludedPaths: swiftNames })),
				packageProducts: z.array(z.strictObject({ name: z.string(), packageIndex: z.int().nonnegative().nullable() })),
				targetNames: swiftNames,
			}),
		),
	}),
})

export const sourceReaderPackageManifest = z.discriminatedUnion("manifestKind", [
	z.strictObject({
		manifestKind: z.literal("podfile"),
		path: z.string(),
		pods: z.array(z.strictObject({ name: z.string(), requirements: z.array(z.string()), line: lineNumber })),
		isIncomplete: z.boolean(),
	}),
	swiftManifest,
	xcodeManifest,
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
	// a Gemfile, a gems.rb, a gemspec or a file that a Gemfile evaluates. its rows hold the code as written, because no
	// line of it runs
	z.strictObject({
		manifestKind: z.literal("bundler"),
		path: z.string(),
		// the gem that a gemspec describes
		gemName: z.string().optional(),
		rubyRequirements: z.array(z.string()),
		// the file with the version of Ruby
		rubyVersionPath: z.string().optional(),
		// the files whose lines count as its own
		evaluatedPaths: z.array(z.string()),
		// whether the file declares gems that the source reader could not name
		hasUnreadGems: z.boolean(),
		requires: z.array(
			z.strictObject({
				gemName: z.string(),
				versionRequirements: z.array(z.string()),
				// a gem of the default group has no group
				groups: z.array(z.string()),
				source: z.enum(gemSources),
				isConditional: z.boolean(),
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

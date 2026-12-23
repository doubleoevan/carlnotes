// join a Gradle project's build file with the blocks of the root build file that apply to it, the version catalog and
// the Gradle properties
import { posix } from "node:path"
import type { GradleBuild, SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReader"
import { type GradleCatalog, toCatalogVersion, toGradleCatalog } from "./gradleCatalog"
import type { DeclarationLine, ModelProperties, PropertyModel } from "./mavenPomModel"
import { listFolderChain } from "./packageManifestPaths"

export const SPRING_BOOT_PLUGIN_ID = "org.springframework.boot"

// a row with the build file that holds it
type FileRow<Row> = Row & { filePath: string }
export type GradleDependencyRow = FileRow<GradleBuild["dependencies"][number]>

// a plugin with the id and the version that its row or the catalog gives
type GradlePlugin = { pluginId?: string; pluginVersion?: string; declaredAt: DeclarationLine }

// the rows that decide the versions of a project's packages
type GradleVersionRows = {
	platformRows: GradleDependencyRow[]
	managedDependencies: FileRow<GradleBuild["managedDependencies"][number]>[]
	bomImports: FileRow<GradleBuild["bomImports"][number]>[]
	appliedPlugins: GradlePlugin[]
}

/** One Gradle project. A list that can hold rows of the root build file's blocks holds those rows first. */
export type GradleProject = GradleVersionRows & {
	buildFilePath: string
	workspace: string
	buildRootFolder: string
	// the packages that the project's own file declares, and the ones that a block of the root file adds to it
	dependencyRows: GradleDependencyRow[]
	rootDependencies: GradleDependencyRow[]
	// how many rows the project takes over from the root build file
	rootRowCount: number
	// the plugin that sets the version of Spring Boot. a root build file often names the version alone
	springBootPlugin?: GradlePlugin

	// the values that a text of the build can name. a BOM's property can have a value of its own
	propertyModel: PropertyModel
	bomPropertyLayers: ModelProperties[]
	gradleCatalog?: GradleCatalog
	javaRelease?: number
}

type GradleProjectReaderOptions = { files: Map<string, string>; packageManifests: SourceReaderPackageManifest[] }

/**
 * Creates the reader that returns the projects of a build file.
 */
export function createGradleProjectReader({
	files,
	packageManifests,
}: GradleProjectReaderOptions): (gradleBuild: GradleBuild) => GradleProject[] {
	const gradleBuilds = packageManifests.filter((packageManifest) => packageManifest.manifestKind === "gradleBuild")
	const buildsByFolder = Map.groupBy(gradleBuilds, ({ path }) => posix.dirname(path))
	const settingsFolders = new Set(
		packageManifests
			.filter(({ manifestKind }) => manifestKind === "gradleSettings")
			.map(({ path }) => posix.dirname(path)),
	)
	const catalogsByPath = new Map(
		packageManifests
			.filter((packageManifest) => packageManifest.manifestKind === "gradleVersionCatalog")
			.map((versionCatalog) => [versionCatalog.path, versionCatalog]),
	)

	// read the root files of a build once for all of its projects
	const rootFilesByFolder = new Map<string, GradleRootFiles>()
	const readRootFiles = (buildRootFolder: string): GradleRootFiles => {
		const versionCatalog = catalogsByPath.get(posix.join(buildRootFolder, "gradle/libs.versions.toml"))
		return toGradleRootFiles({
			buildRootFolder,
			rootBuilds: buildsByFolder.get(buildRootFolder) ?? [],
			gradleProperties: readGradleProperties(files, buildRootFolder),
			gradleCatalog: versionCatalog && toGradleCatalog(versionCatalog),
		})
	}
	return (gradleBuild) => {
		// the nearest settings file marks the root of the build. a project with none is a build of its own
		const workspace = posix.dirname(gradleBuild.path)
		const buildRootFolder = listFolderChain(workspace).find((folder) => settingsFolders.has(folder)) ?? workspace
		const projectFiles: ProjectFiles = {
			gradleBuild,
			gradleProperties: readGradleProperties(files, workspace),
			rootFiles: rootFilesByFolder.getOrInsertComputed(buildRootFolder, () => readRootFiles(buildRootFolder)),
		}

		// the packages of a subprojects block belong to the file that declares them
		const gradleProject = toGradleProject(projectFiles, (buildRow) => buildRow.appliesTo !== "subprojects")
		return [gradleProject, ...listSubprojectsProject(projectFiles)]
	}
}

// the files in the root folder of a build, which every project of the build reads
type GradleRootFiles = {
	buildRootFolder: string
	gradleCatalog?: GradleCatalog
	// the rows of blocks, the values and the Java release that the root build file gives to the other projects
	versionRows: GradleVersionRows
	springBootPlugin?: GradlePlugin
	dependencyRows: GradleDependencyRow[]
	propertyLayers: ModelProperties[]
	bomProperties: ModelProperties
	javaRelease?: string
}

type GradleRootFilesOptions = Pick<GradleRootFiles, "buildRootFolder" | "gradleCatalog"> & {
	// a folder can hold a build file in each DSL
	rootBuilds: GradleBuild[]
	gradleProperties: ModelProperties
}

function toGradleRootFiles({
	buildRootFolder,
	gradleCatalog,
	rootBuilds,
	gradleProperties,
}: GradleRootFilesOptions): GradleRootFiles {
	// a project takes over the rows of an allprojects or a subprojects block
	const isBlockRow = ({ appliesTo }: ProjectGroupRow): boolean => !!appliesTo
	return {
		buildRootFolder,
		gradleCatalog,
		versionRows: listVersionRows({ gradleBuilds: rootBuilds, gradleCatalog, isApplied: isBlockRow }),
		springBootPlugin: findSpringBootPlugin(rootBuilds, gradleCatalog),
		dependencyRows: rootBuilds.flatMap((rootBuild) => listPackageRows(rootBuild, isBlockRow)),
		// Gradle sets the root folder's properties on each project, so they win over the values of the root build file
		// ponytail: a root `val` of the same name still wins inside a subprojects block. have the crate mark a `val` if a
		// build gives one name two values
		propertyLayers: [gradleProperties, toProperties(rootBuilds, ({ constants: buildConstants }) => buildConstants)],
		bomProperties: toProperties(rootBuilds, ({ bomProperties }) => bomProperties),
		javaRelease: findJavaRelease(rootBuilds),
	}
}

type ProjectGroupRow = Pick<GradleBuild["dependencies"][number], "appliesTo">

type ListVersionRowsOptions = {
	gradleBuilds: GradleBuild[]
	isApplied: (buildRow: ProjectGroupRow) => boolean
	gradleCatalog?: GradleCatalog
}

function listVersionRows({ gradleBuilds, isApplied, gradleCatalog }: ListVersionRowsOptions): GradleVersionRows {
	const listRows = <Row extends object>(selectRows: (gradleBuild: GradleBuild) => Row[]): FileRow<Row>[] =>
		gradleBuilds.flatMap((gradleBuild) => toFileRows(gradleBuild, selectRows(gradleBuild)))
	return {
		platformRows: listRows(listShippedRows).filter((buildRow) => !!buildRow.platform && isApplied(buildRow)),
		// a constraint on a test configuration sets no version of what ships
		managedDependencies: listRows(({ managedDependencies }) => managedDependencies).filter(
			(buildRow) => isApplied(buildRow) && isShippedConfiguration(buildRow.configuration ?? ""),
		),
		bomImports: listRows(({ bomImports }) => bomImports).filter(isApplied),
		appliedPlugins: listRows(({ plugins: buildPlugins }) => buildPlugins)
			.filter(isApplied)
			.map((pluginRow) => toGradlePlugin(pluginRow, gradleCatalog)),
	}
}

// a row that applies no plugin can still set its version
function findSpringBootPlugin(gradleBuilds: GradleBuild[], gradleCatalog?: GradleCatalog): GradlePlugin | undefined {
	return gradleBuilds
		.flatMap((gradleBuild) => toFileRows(gradleBuild, gradleBuild.plugins))
		.map((pluginRow) => toGradlePlugin(pluginRow, gradleCatalog))
		.find(({ pluginId, pluginVersion }) => pluginId === SPRING_BOOT_PLUGIN_ID && !!pluginVersion)
}

function toGradlePlugin(
	{
		id: pluginId,
		version: pluginVersion,
		catalogAccessor = "",
		filePath,
		line,
	}: FileRow<GradleBuild["plugins"][number]>,
	gradleCatalog?: GradleCatalog,
): GradlePlugin {
	// a plugin that the build file names itself
	const catalogPlugin = gradleCatalog?.pluginsByAccessor.get(catalogAccessor)
	if (!gradleCatalog || !catalogPlugin) {
		return {
			pluginId,
			pluginVersion: pluginVersion && toPropertyPlaceholders(pluginVersion),
			declaredAt: { filePath, line },
		}
	}

	// an alias takes its id and its version from the catalog
	return {
		pluginId: catalogPlugin.id,
		pluginVersion: toCatalogVersion(catalogPlugin),
		declaredAt: { filePath: gradleCatalog.path, line: catalogPlugin.line },
	}
}

function toFileRows<Row extends object>({ path: filePath }: GradleBuild, buildRows: Row[]): FileRow<Row>[] {
	return buildRows.map((buildRow) => ({ ...buildRow, filePath }))
}

function listShippedRows({ dependencies }: GradleBuild): GradleBuild["dependencies"] {
	return dependencies.filter(({ configuration: configurationName }) => isShippedConfiguration(configurationName))
}

// a platform is no package that code uses
function listPackageRows(
	gradleBuild: GradleBuild,
	isApplied: (buildRow: ProjectGroupRow) => boolean,
): GradleDependencyRow[] {
	return toFileRows(gradleBuild, listShippedRows(gradleBuild)).filter(
		(buildRow) => isApplied(buildRow) && !buildRow.platform,
	)
}

/**
 * Checks whether a configuration can put a package on a classpath that ships.
 */
export function isShippedConfiguration(configurationName: string): boolean {
	// a test configuration and an annotation processor ship nothing
	return !/^test|Test|^(?:kapt|ksp)(?![a-z])|[aA]nnotationProcessor/.test(configurationName)
}

// a later value of one name wins
function toProperties(
	gradleBuilds: GradleBuild[],
	selectConstants: (gradleBuild: GradleBuild) => GradleBuild["constants"],
): ModelProperties {
	return new Map(
		gradleBuilds.flatMap((gradleBuild) =>
			toFileRows(gradleBuild, selectConstants(gradleBuild)).map(
				({ name: propertyName, value: propertyValue, filePath, line }) => [
					propertyName,
					{ propertyValue: toPropertyPlaceholders(propertyValue), declaredAt: { filePath, line } },
				],
			),
		),
	)
}

function findJavaRelease(gradleBuilds: GradleBuild[]): string | undefined {
	return gradleBuilds.find(({ javaRelease }) => !!javaRelease)?.javaRelease?.value
}

// each line of a properties file sets one name. a comment starts with # or !
function readGradleProperties(files: Map<string, string>, folder: string): ModelProperties {
	const filePath = posix.join(folder, "gradle.properties")
	const gradleProperties: ModelProperties = new Map()
	for (const [i, lineText] of (files.get(filePath) ?? "").split("\n").entries()) {
		// a name ends at a space, a colon or an equals sign
		const propertyText = lineText.trim()
		const [propertyName = ""] = propertyText.match(/^[^\s#!:=][^\s:=]*/) ?? []

		// the value starts after that character
		const propertyValue = propertyText.slice(propertyName.length).replace(/^\s*[:=]?\s*/, "")
		if (propertyName && propertyValue) {
			gradleProperties.set(propertyName, { propertyValue, declaredAt: { filePath, line: i + 1 } })
		}
	}
	return gradleProperties
}

type ProjectFiles = {
	gradleBuild: GradleBuild
	gradleProperties: ModelProperties
	rootFiles: GradleRootFiles
}

function toGradleProject(
	{ gradleBuild, gradleProperties, rootFiles }: ProjectFiles,
	isOwnRow: (buildRow: ProjectGroupRow) => boolean,
): GradleProject {
	// the root project takes nothing over from itself
	const workspace = posix.dirname(gradleBuild.path)
	const { buildRootFolder, gradleCatalog } = rootFiles
	const inheritedFiles = workspace === buildRootFolder ? undefined : rootFiles
	const ownRows = listVersionRows({ gradleBuilds: [gradleBuild], isApplied: isOwnRow, gradleCatalog })
	const rootRows = inheritedFiles?.versionRows ?? listVersionRows({ gradleBuilds: [], isApplied: isOwnRow })

	// the nearest value of a name wins. the catalog's own names come first and the values of the root folder's files last
	const propertyLayers = [
		gradleCatalog?.versionProperties ?? new Map(),
		toProperties([gradleBuild], ({ constants: buildConstants }) => buildConstants),
		gradleProperties,
		...(inheritedFiles?.propertyLayers ?? []),
	]
	const javaRelease = findJavaRelease([gradleBuild]) ?? inheritedFiles?.javaRelease
	const rootDependencies = inheritedFiles?.dependencyRows ?? []
	return {
		buildFilePath: gradleBuild.path,
		workspace,
		buildRootFolder,
		dependencyRows: listPackageRows(gradleBuild, isOwnRow),
		rootDependencies,
		rootRowCount: Object.values(rootRows).reduce(
			(rowCount, buildRows) => rowCount + buildRows.length,
			rootDependencies.length,
		),

		// the settings that decide versions
		platformRows: [...rootRows.platformRows, ...ownRows.platformRows],
		managedDependencies: [...rootRows.managedDependencies, ...ownRows.managedDependencies],
		bomImports: [...rootRows.bomImports, ...ownRows.bomImports],
		appliedPlugins: [...rootRows.appliedPlugins, ...ownRows.appliedPlugins],
		springBootPlugin: findSpringBootPlugin([gradleBuild], gradleCatalog) ?? inheritedFiles?.springBootPlugin,

		// the values that the build names
		propertyModel: { propertyLayers, resolvedProperties: new Map() },
		bomPropertyLayers: [
			toProperties([gradleBuild], ({ bomProperties }) => bomProperties),
			...(inheritedFiles ? [inheritedFiles.bomProperties] : []),
		],
		gradleCatalog,
		javaRelease: javaRelease ? Number(javaRelease) : undefined,
	}
}

// list the project of a file's subprojects block, or none if the block declares no package
function listSubprojectsProject(projectFiles: ProjectFiles): GradleProject[] {
	if (!projectFiles.gradleBuild.dependencies.some(({ appliesTo }) => appliesTo === "subprojects")) {
		return []
	}

	// a subproject takes the rows of both blocks. the root project already has the packages of allprojects
	const gradleProject = toGradleProject(projectFiles, (buildRow) => !!buildRow.appliesTo)
	const dependencyRows = gradleProject.dependencyRows.filter(({ appliesTo }) => appliesTo === "subprojects")
	return dependencyRows.length ? [{ ...gradleProject, dependencyRows }] : []
}

/**
 * Writes each property of a Gradle text as `${name}`, the one form that the version resolver reads.
 */
export function toPropertyPlaceholders(gradleText: string): string {
	return gradleText.replace(
		/\$(?:(\w+)|\{([^{}]+)\})/g,
		(_placeholder, propertyName: string | undefined, propertyExpression = "") =>
			`\${${propertyName ?? toPropertyName(propertyExpression)}}`,
	)
}

// `rootProject.ext.slf4jVersion`, `property("slf4jVersion")`, `extra["slf4jVersion"]` and `libs.versions.slf4j.get()`
// each read one property
function toPropertyName(propertyExpression: string): string {
	const quotedName = propertyExpression.match(/["']([^"']+)["']/)?.[1]
	return quotedName ?? propertyExpression.trim().replace(/^(?:(?:rootProject|project|ext|extra)\.)+|\.get\(\)$/g, "")
}

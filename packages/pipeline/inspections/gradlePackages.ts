// name the packages and the BOMs that a Gradle project's rows declare, through its version catalog and its plugins
import { type GradlePackage, listCatalogPackages } from "./gradleCatalog"
import { type GradleProject, SPRING_BOOT_PLUGIN_ID, toPropertyPlaceholders } from "./gradleProjects"
import { type DeclarationLine, resolveArtifact } from "./mavenPomModel"
import type { MavenArtifact } from "./mavenRegistry"

const DEPENDENCY_MANAGEMENT_PLUGIN_ID = "io.spring.dependency-management"
const SPRING_BOOT_BOM = { groupId: "org.springframework.boot", artifactId: "spring-boot-dependencies" }

/** A BOM that a Gradle file names. One whose name the file computes has no package. */
export type GradleBomRow = {
	bomPackage?: GradlePackage
	declaredAt: DeclarationLine
	// the BOM's versions win over every other one, even a higher one
	isEnforced?: boolean
}

type NamedPackageRow = DeclarationLine & {
	coordinate?: MavenArtifact & { version?: string }
	catalogAccessor?: string
	isSpringBootBom?: boolean
}

/**
 * Lists the packages that a row names, or returns undefined if the row's name stays unknown.
 */
export function listRowPackages(
	gradleProject: GradleProject,
	packageRow: NamedPackageRow,
): GradlePackage[] | undefined {
	// the build script's constant names Spring Boot's BOM
	const { coordinate: packageCoordinate, catalogAccessor, isSpringBootBom, filePath, line } = packageRow
	if (isSpringBootBom) {
		return [toSpringBootBom(gradleProject, { filePath, line })]
	}

	// an accessor names an entry of the catalog. a bundle names several packages
	const { gradleCatalog, propertyModel } = gradleProject
	if (catalogAccessor) {
		return gradleCatalog && listCatalogPackages(gradleCatalog, catalogAccessor)
	}
	if (!packageCoordinate) {
		return undefined
	}

	// a coordinate can hold a property in each of its parts
	const resolvedArtifact = resolveArtifact(propertyModel, {
		groupId: toPropertyPlaceholders(packageCoordinate.groupId),
		artifactId: toPropertyPlaceholders(packageCoordinate.artifactId),
	})
	// `1.0!!` is the short form of a version that nothing can raise
	const packageVersion =
		packageCoordinate.version && toPropertyPlaceholders(packageCoordinate.version.replace(/!!$/, ""))
	return resolvedArtifact && [{ ...resolvedArtifact, version: packageVersion, declaredAt: { filePath, line } }]
}

/**
 * Lists the BOMs that a project names with `platform(...)` or `enforcedPlatform(...)`.
 */
// ponytail: platform(project(...)) gives no version. read that project's constraints if builds with one need them
export function listPlatforms(gradleProject: GradleProject): GradleBomRow[] {
	return gradleProject.platformRows
		.filter(({ projectPath }) => !projectPath)
		.map((platformRow) => ({
			...toBomRow(gradleProject, platformRow),
			isEnforced: platformRow.platform === "enforcedPlatform",
		}))
}

function toBomRow(gradleProject: GradleProject, packageRow: NamedPackageRow): GradleBomRow {
	const [bomPackage] = listRowPackages(gradleProject, packageRow) ?? []
	return { bomPackage, declaredAt: { filePath: packageRow.filePath, line: packageRow.line } }
}

/**
 * Lists the BOMs that the Spring dependency management plugin imports, in order. Spring Boot's own comes first and then
 * each BOM of the build files.
 */
// ponytail: Spring Boot's BOM is always first. order it by file if a root block imports a BOM that overlaps it
export function listSpringBoms(gradleProject: GradleProject): GradleBomRow[] {
	// only the dependency management plugin can read these blocks, so a block proves that the plugin is applied
	const { appliedPlugins, bomImports, managedDependencies } = gradleProject
	const isDependencyManagementApplied =
		appliedPlugins.some(({ pluginId }) => pluginId === DEPENDENCY_MANAGEMENT_PLUGIN_ID) ||
		managedDependencies.some(({ source: rowSource }) => rowSource === "dependencyManagement") ||
		bomImports.length > 0

	// a project without the plugin imports no BOM this way
	if (!isDependencyManagementApplied) {
		return []
	}

	// the Spring Boot plugin adds its own BOM before the build file adds another one
	const springBootPlugin = appliedPlugins.find(({ pluginId }) => pluginId === SPRING_BOOT_PLUGIN_ID)
	const bomRows = bomImports.map((bomImport) =>
		toBomRow(gradleProject, { ...bomImport, coordinate: splitCoordinate(bomImport.coordinate) }),
	)
	if (!springBootPlugin) {
		return bomRows
	}
	const springBootBom = toSpringBootBom(gradleProject, springBootPlugin.declaredAt)
	return [{ bomPackage: springBootBom, declaredAt: springBootBom.declaredAt }, ...bomRows]
}

// a BOM import is one text. a property in its version can hold a colon
function splitCoordinate(coordinateText = ""): NamedPackageRow["coordinate"] {
	const [, groupId, artifactId, packageVersion] = coordinateText.match(/^([^:]+):([^:]+)(?::(.+))?$/) ?? []
	return groupId && artifactId ? { groupId, artifactId, version: packageVersion } : undefined
}

// Spring Boot's BOM has the version of the Spring Boot plugin. an unknown plugin version leaves the BOM without one
function toSpringBootBom({ springBootPlugin }: GradleProject, declaredAt: DeclarationLine): GradlePackage {
	return {
		...SPRING_BOOT_BOM,
		version: springBootPlugin?.pluginVersion,
		declaredAt: springBootPlugin?.declaredAt ?? declaredAt,
	}
}

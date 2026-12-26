// index a build's version catalog by the names that a build file gives to its entries
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import type { DeclarationLine, ModelProperties } from "./mavenPomModel"
import type { MavenArtifact } from "./mavenRegistry"

type GradleVersionCatalog = Extract<SourceReaderPackageManifest, { manifestKind: "gradleVersionCatalog" }>

/** A version catalog with each entry under its accessor. */
export type GradleCatalog = {
	path: string
	librariesByAccessor: Map<string, GradleVersionCatalog["libraries"][number]>
	bundlesByAccessor: Map<string, GradleVersionCatalog["bundles"][number]>
	pluginsByAccessor: Map<string, GradleVersionCatalog["plugins"][number]>
	// the entries of [versions], which a build file reads as libs.versions.<name>
	versionProperties: ModelProperties
}

/** A package that a Gradle file names. The version is as written, with each property in the form of a POM. */
export type GradlePackage = MavenArtifact & { version?: string; declaredAt: DeclarationLine }

/**
 * Indexes a catalog once for every project of its build.
 */
export function toGradleCatalog({
	path: filePath,
	libraries: catalogLibraries,
	bundles: catalogBundles,
	plugins: catalogPlugins,
	versions: catalogVersions,
}: GradleVersionCatalog): GradleCatalog {
	return {
		path: filePath,
		librariesByAccessor: groupByAccessor(catalogLibraries),
		bundlesByAccessor: groupByAccessor(catalogBundles),
		pluginsByAccessor: groupByAccessor(catalogPlugins),
		versionProperties: new Map(
			catalogVersions.map(({ name: versionName, version: versionText, line }) => [
				toCatalogPropertyName(versionName),
				{ propertyValue: versionText, declaredAt: { filePath, line } },
			]),
		),
	}
}

function groupByAccessor<Entry extends { alias: string }>(catalogEntries: Entry[]): Map<string, Entry> {
	return new Map(catalogEntries.map((catalogEntry) => [toAccessorName(catalogEntry.alias), catalogEntry]))
}

// a build file writes a catalog name with a dot for each separator
function toAccessorName(catalogName: string): string {
	return catalogName.replace(/[-_]/g, ".")
}

function toCatalogPropertyName(versionName: string): string {
	return `libs.versions.${toAccessorName(versionName)}`
}

/**
 * Lists the packages of a library or of a bundle. An accessor or a bundle that names a missing library gives undefined.
 */
export function listCatalogPackages(
	{ path: filePath, librariesByAccessor, bundlesByAccessor }: GradleCatalog,
	catalogAccessor: string,
): GradlePackage[] | undefined {
	// a bundle lists the aliases of its libraries
	const bundleName = catalogAccessor.match(/^bundles\.(.+)$/)?.[1]
	const libraryNames = bundleName
		? (bundlesByAccessor.get(bundleName)?.libraries.map(toAccessorName) ?? [])
		: [catalogAccessor]

	// name each library with its version in the catalog
	const catalogPackages = libraryNames.flatMap((libraryName): GradlePackage[] => {
		const catalogLibrary = librariesByAccessor.get(libraryName)
		if (!catalogLibrary) {
			return []
		}
		const { groupId, artifactId, line } = catalogLibrary
		return [{ groupId, artifactId, version: toCatalogVersion(catalogLibrary), declaredAt: { filePath, line } }]
	})

	// a name that the catalog lacks leaves the whole row unknown
	return catalogPackages.length > 0 && catalogPackages.length === libraryNames.length ? catalogPackages : undefined
}

/**
 * Returns the version of a catalog entry. An entry writes its version or names an entry of `[versions]`.
 */
export function toCatalogVersion({
	version: packageVersion,
	versionRef,
}: {
	version?: string
	versionRef?: string
}): string | undefined {
	return versionRef ? `\${${toCatalogPropertyName(versionRef)}}` : packageVersion
}

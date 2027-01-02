// list the packages that a manifest names directly, with one function for each format
// the functions for JSON and TOML throw an error if they can't parse the text
import { parseRepositoryToml } from "../inspections/parseRepositoryToml"

// the tables of dependencies in a package.json, a composer.json and a Cargo.toml
const NPM_DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]
const COMPOSER_DEPENDENCY_FIELDS = ["require", "require-dev"]
const CARGO_DEPENDENCY_FIELDS = ["dependencies", "dev-dependencies", "build-dependencies"]

// a Python requirement: a name, then nothing, its extras, a version, a marker or a comment. a name with an address is a
// file from somewhere else
const PYTHON_REQUIREMENT_PATTERN = /^([A-Za-z0-9][\w.-]*)[ \t]*(?:$|[[(;#<>]|[=!~]=)/

// a gem in a Gemfile, a package in an MSBuild file and a package in a Package.swift
const GEM_PATTERN = /^[ \t]*gem[ \t]+["']([\w.-]+)["']/gm
const NUGET_PACKAGE_PATTERN =
	/<(?:PackageVersion|PackageReference|GlobalPackageReference)\s(?:[^<>]*\s)?(?:Include|Update)\s*=\s*["']([\w.-]+)["']/g
const SWIFT_PACKAGE_PATTERN = /\burl:[ \t]*"https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?"/gi

// a dependency in a pom.xml, and its two forms in a Gradle file. a Gradle group without a dot, such as junit, needs a
// version, because "HH:mm" and "-Xlint:unchecked" look like a dependency
const POM_DEPENDENCY_PATTERN =
	/<dependency>\s*<groupId>\s*([\w.-]+)\s*<\/groupId>\s*<artifactId>\s*([\w.-]+)\s*<\/artifactId>/g
const GRADLE_TEXT_DEPENDENCY_PATTERN = /["']([\w-]+(?:\.[\w-]+)*):([\w.-]+)(?::([^"'\s]*))?["']/g
const GRADLE_FIELDS_DEPENDENCY_PATTERN = /\bgroup\s*[=:]\s*["']([\w.-]+)["']\s*,\s*name\s*[=:]\s*["']([\w.-]+)["']/g

/**
 * Lists the packages of a package.json.
 */
export function listNpmDependencies(manifestText: string): string[] {
	return listFieldKeys(toManifestTable(JSON.parse(manifestText)), NPM_DEPENDENCY_FIELDS)
}

/**
 * Lists the packages of a composer.json.
 */
export function listComposerDependencies(manifestText: string): string[] {
	const dependencyNames = listFieldKeys(toManifestTable(JSON.parse(manifestText)), COMPOSER_DEPENDENCY_FIELDS)
	return dependencyNames.map((dependencyName) => dependencyName.toLowerCase())
}

/**
 * Lists the packages of a pyproject.toml, in the standard tables and in Poetry's own tables.
 */
export function listPyprojectDependencies(manifestText: string): string[] {
	const pyprojectTable = toManifestTable(parseRepositoryToml(manifestText))
	const projectTable = toManifestTable(pyprojectTable.project)
	const requirementLists = [
		projectTable.dependencies,
		...Object.values(toManifestTable(projectTable["optional-dependencies"])),
		...Object.values(toManifestTable(pyprojectTable["dependency-groups"])),
	]
	const pythonRequirements = requirementLists.flatMap((requirementList) =>
		Array.isArray(requirementList) ? requirementList : [],
	)

	// Poetry has a table with one key for each package, and one key for Python itself
	const poetryTable = toManifestTable(toManifestTable(pyprojectTable.tool).poetry)
	const poetryGroups = [poetryTable, ...Object.values(toManifestTable(poetryTable.group)).map(toManifestTable)]
	const poetryPackageNames = poetryGroups.flatMap((poetryGroup) =>
		listFieldKeys(poetryGroup, ["dependencies", "dev-dependencies"]),
	)
	return [
		...pythonRequirements.flatMap(toRequirementNames),
		...poetryPackageNames.filter((packageName) => packageName !== "python"),
	]
}

/**
 * Lists the packages of a requirements.txt or a setup.cfg.
 */
export function listRequirementsFileDependencies(manifestText: string): string[] {
	return manifestText.split("\n").flatMap(toRequirementNames)
}

/**
 * Lists the crates of a Cargo.toml and of its workspace and platform tables, without the repository's own crates.
 */
export function listCargoDependencies(manifestText: string): string[] {
	const cargoManifest = toManifestTable(parseRepositoryToml(manifestText))
	const cargoTables = [
		cargoManifest,
		toManifestTable(cargoManifest.workspace),
		...Object.values(toManifestTable(cargoManifest.target)).map(toManifestTable),
	]
	const cargoDependencies = cargoTables.flatMap((cargoTable) =>
		CARGO_DEPENDENCY_FIELDS.flatMap((dependencyField) => Object.entries(toManifestTable(cargoTable[dependencyField]))),
	)

	// leave out the repository's own crates. a crate can have another name in the code than on crates.io
	return cargoDependencies.flatMap(([nameInCode, crateDependency]) => {
		const { path: crateFolder, package: crateName } = toManifestTable(crateDependency)
		return crateFolder ? [] : [typeof crateName === "string" ? crateName : nameInCode]
	})
}

/**
 * Lists the gems of a Gemfile.
 */
export function listGemfileDependencies(manifestText: string): string[] {
	return listMatchedPackageNames(manifestText, GEM_PATTERN)
}

/**
 * Lists the packages of an MSBuild file.
 */
export function listNugetDependencies(manifestText: string): string[] {
	return listMatchedPackageNames(manifestText, NUGET_PACKAGE_PATTERN)
}

/**
 * Lists the modules that a go.mod requires directly.
 */
export function listGoDependencies(manifestText: string): string[] {
	return manifestText.split("\n").flatMap((goModLine) => {
		// leave out an indirect module, which no package of the repository imports
		const [modulePath = "", moduleVersion = ""] = goModLine
			.trim()
			.replace(/^require\s+/, "")
			.split(/\s+/)
		return /^v\d/.test(moduleVersion) && !goModLine.includes("// indirect") ? [modulePath] : []
	})
}

/**
 * Lists the packages of a Package.swift that are on GitHub.
 */
export function listSwiftDependencies(manifestText: string): string[] {
	return listMatchedPackageNames(manifestText, SWIFT_PACKAGE_PATTERN).map(
		(repositoryName) => `github.com/${repositoryName.toLowerCase()}`,
	)
}

/**
 * Lists the packages of a pom.xml.
 */
export function listPomDependencies(manifestText: string): string[] {
	return [...manifestText.matchAll(POM_DEPENDENCY_PATTERN)].map(([, groupId, artifactId]) => `${groupId}:${artifactId}`)
}

/**
 * Lists the packages of a build.gradle or a build.gradle.kts.
 */
export function listGradleDependencies(manifestText: string): string[] {
	const packageNamesInText = [...manifestText.matchAll(GRADLE_TEXT_DEPENDENCY_PATTERN)]
		.filter(([, groupId = "", , dependencyVersion = ""]) => groupId.includes(".") || /^[\d$]/.test(dependencyVersion))
		.map(([, groupId, artifactId]) => `${groupId}:${artifactId}`)
	const packageNamesInFields = [...manifestText.matchAll(GRADLE_FIELDS_DEPENDENCY_PATTERN)].map(
		([, groupId, artifactId]) => `${groupId}:${artifactId}`,
	)
	return [...packageNamesInText, ...packageNamesInFields]
}

/**
 * Lists the packages of a Gradle version catalog.
 */
export function listGradleCatalogDependencies(manifestText: string): string[] {
	const catalogLibraries = Object.values(toManifestTable(toManifestTable(parseRepositoryToml(manifestText)).libraries))
	return catalogLibraries.flatMap((catalogLibrary) => {
		// a library is a text with its version, or a table with its module or with its group and name
		const { module: libraryModule, group: groupId, name: artifactId } = toManifestTable(catalogLibrary)
		if (typeof catalogLibrary === "string") {
			return catalogLibrary.split(":", 2).join(":")
		}

		// a table without a text in the right place names no library
		if (typeof libraryModule === "string") {
			return libraryModule
		}
		return typeof groupId === "string" && typeof artifactId === "string" ? `${groupId}:${artifactId}` : []
	})
}

// a requirement's name. an address, an option or another line of a file names no package
function toRequirementNames(pythonRequirement: unknown): string[] {
	const packageName =
		typeof pythonRequirement === "string" ? pythonRequirement.trim().match(PYTHON_REQUIREMENT_PATTERN)?.[1] : undefined
	return packageName ? [packageName] : []
}

function listMatchedPackageNames(manifestText: string, packagePattern: RegExp): string[] {
	return [...manifestText.matchAll(packagePattern)].flatMap(([, packageName]) => packageName ?? [])
}

function listFieldKeys(manifestTable: Record<string, unknown>, fieldNames: string[]): string[] {
	return fieldNames.flatMap((fieldName) => Object.keys(toManifestTable(manifestTable[fieldName])))
}

// a table of a document. any other value reads as an empty table
function toManifestTable(manifestValue: unknown): Record<string, unknown> {
	return manifestValue && typeof manifestValue === "object" && !Array.isArray(manifestValue)
		? (manifestValue as Record<string, unknown>)
		: {}
}

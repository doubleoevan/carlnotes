// decide which packages the nuget.config files of a repository take from another source than nuget.org
import { posix } from "node:path"
import { XMLParser } from "fast-xml-parser"
import { z } from "zod"
import { spendSteps, type WorkBudget } from "./workBudget"
import { parseXmlDocument } from "./xmlDocument"

/**
 * Checks whether the settings of a project's folder take a package from another source than nuget.org.
 */
export type OtherSourceCheck = (projectFolder: string, packageName: string) => boolean

// what the nuget.config files of a folder and of the folders above it say together. a source has a key in any letter case
type SourceSettings = {
	addressBySourceKey: Map<string, string>
	patternsBySourceKey: Map<string, string[]>
	// whether nuget.org serves the packages of a pattern, and whether the mapping names nuget.org at all
	isNugetByPattern: Map<string, boolean>
	hasNugetSource: boolean
}

// the settings of a repository with no nuget.config
const NO_SETTINGS: SourceSettings = {
	addressBySourceKey: new Map(),
	patternsBySourceKey: new Map(),
	isNugetByPattern: new Map(),
	hasNugetSource: false,
}

// the pattern of every package
const ANY_PACKAGE_PATTERN = "*"
// NuGet's own settings give nuget.org this key
const NUGET_SOURCE_KEY = "nuget.org"
const NUGET_ADDRESS_PATTERN = /^https?:\/\/(?:[\w-]+\.)*nuget\.org(?:[:/]|$)/i

// how many characters of a nuget.config take one step, and how many steps each source and pattern takes that the file
// repeats from the folders above it. the settings of each folder stay in memory
const CONFIG_LENGTH_OF_STEP = 8
const REPEATED_ENTRY_STEPS = 4

// the elements that repeat
const LIST_ELEMENTS = new Set(["add", "packageSource", "package"])
const xmlParser = new XMLParser({
	parseTagValue: false,
	ignoreAttributes: false,
	attributeNamePrefix: "",
	isArray: (tagName) => LIST_ELEMENTS.has(tagName),
})

// an element without content is an empty text, so each part counts as empty if it has another shape
const configSchema = z.object({
	configuration: z.object({
		packageSources: z
			.object({ add: z.array(z.object({ key: z.string(), value: z.string().default("") })).catch([]) })
			.catch({ add: [] }),
		packageSourceMapping: z
			.object({
				// drops the mapping of the folders above
				clear: z.unknown().optional(),
				packageSource: z
					.array(z.object({ key: z.string(), package: z.array(z.object({ pattern: z.string() })).catch([]) }))
					.catch([]),
			})
			.catch({ clear: undefined, packageSource: [] }),
	}),
})

/**
 * Creates the check of a repository's package sources from its nuget.config files.
 */
export function createOtherSourceCheck(snapshotFiles: Map<string, string>, workBudget: WorkBudget): OtherSourceCheck {
	// NuGet reads the file in any letter case
	const configTextsByFolder = new Map(
		[...snapshotFiles]
			.filter(([filePath]) => /(?:^|\/)nuget\.config$/i.test(filePath))
			.map(([filePath, configText]) => [posix.dirname(filePath), configText]),
	)

	// a folder takes the settings of the folder above it and changes them with its own file
	const settingsByFolder = new Map<string, SourceSettings>()
	const readSettings = (folderPath: string): SourceSettings =>
		settingsByFolder.getOrInsertComputed(folderPath, () => {
			const parentSettings = folderPath === "." ? NO_SETTINGS : readSettings(posix.dirname(folderPath))

			// most folders have no file of their own
			const configText = configTextsByFolder.get(folderPath)
			return configText ? addConfigFile(parentSettings, configText, workBudget) : parentSettings
		})
	return (projectFolder, packageName) => isFromOtherSource(readSettings(projectFolder), packageName.toLowerCase())
}

function addConfigFile(parentSettings: SourceSettings, configText: string, workBudget: WorkBudget): SourceSettings {
	// each file repeats the settings above it
	const { addressBySourceKey: parentAddresses, patternsBySourceKey: parentPatterns } = parentSettings
	const repeatedPatternCount = parentPatterns.values().reduce((sum, { length }) => sum + length, 0)
	const repeatedEntryCount = parentAddresses.size + parentPatterns.size + repeatedPatternCount
	const repeatedSteps = repeatedEntryCount * REPEATED_ENTRY_STEPS
	if (!spendSteps(workBudget, repeatedSteps + configText.length / CONFIG_LENGTH_OF_STEP)) {
		return parentSettings
	}
	const { packageSources, packageSourceMapping } = readConfig(configText)

	// a source that both files name has the settings of the nearer file
	const addressBySourceKey = new Map([
		...parentAddresses,
		...packageSources.add.map((packageSource): [string, string] => [
			packageSource.key.toLowerCase(),
			packageSource.value,
		]),
	])
	const patternsBySourceKey = new Map([
		...(packageSourceMapping.clear === undefined ? parentPatterns : []),
		...packageSourceMapping.packageSource.map(({ key: sourceKey, package: packagePatterns }): [string, string[]] => [
			sourceKey.toLowerCase(),
			packagePatterns.map((packagePattern) => packagePattern.pattern.toLowerCase()),
		]),
	])

	// find the patterns that nuget.org serves. several sources can serve one pattern
	const isNugetByPattern = new Map<string, boolean>()
	let hasNugetSource = false
	for (const [sourceKey, packagePatterns] of patternsBySourceKey) {
		const isNugetSource = isNugetAddress(sourceKey, addressBySourceKey.get(sourceKey))
		hasNugetSource ||= isNugetSource

		// one source on nuget.org is enough
		for (const packagePattern of packagePatterns) {
			isNugetByPattern.set(packagePattern, isNugetSource || !!isNugetByPattern.get(packagePattern))
		}
	}
	return { addressBySourceKey, patternsBySourceKey, isNugetByPattern, hasNugetSource }
}

// a key without an address comes from the settings of the developer's machine
function isNugetAddress(sourceKey: string, sourceAddress: string | undefined): boolean {
	return sourceAddress === undefined ? sourceKey === NUGET_SOURCE_KEY : NUGET_ADDRESS_PATTERN.test(sourceAddress)
}

// NuGet restores nothing with a file that does not parse, so such a file changes nothing here
function readConfig(configText: string): z.infer<typeof configSchema>["configuration"] {
	try {
		return configSchema.parse(parseXmlDocument(xmlParser, configText)).configuration
	} catch {
		return configSchema.parse({ configuration: {} }).configuration
	}
}

function isFromOtherSource({ isNugetByPattern, hasNugetSource }: SourceSettings, packageName: string): boolean {
	// most repositories have no pattern at all
	const packagePattern = isNugetByPattern.size ? findPackagePattern(isNugetByPattern, packageName) : undefined
	if (packagePattern === undefined || isNugetByPattern.get(packagePattern)) {
		return false
	}

	// a company's own server often passes nuget.org's packages on, and then the mapping names nuget.org nowhere
	return packagePattern !== ANY_PACKAGE_PATTERN || hasNugetSource
}

// find the pattern that decides a package's source: its whole name first and then the longest start of it
function findPackagePattern(isNugetByPattern: Map<string, boolean>, packageName: string): string | undefined {
	if (isNugetByPattern.has(packageName)) {
		return packageName
	}

	// the pattern of every package comes last
	for (let prefixLength = packageName.length; prefixLength >= 0; prefixLength--) {
		const startPattern = `${packageName.slice(0, prefixLength)}${ANY_PACKAGE_PATTERN}`
		if (isNugetByPattern.has(startPattern)) {
			return startPattern
		}
	}
	return undefined
}

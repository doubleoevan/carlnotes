// the files as a model may read them: no Python package file shows an index credential, no Cargo, Maven or Gradle file
// shows a private address or a credential's setting, and a Security or Performance view shows no secret value of the
// snapshot
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import {
	ADDRESS_MASK,
	CARGO_PUBLIC_HOSTS,
	MAVEN_PUBLIC_HOSTS,
	maskAcrossContinuedLines,
	maskDependencyAddresses,
	toAddressPattern,
} from "./dependencyAddresses"
import { isGradleScript, isJvmBuildFile, isPythonPackageFile } from "./packageManifestPaths"
import {
	findFileSecretValues,
	findSecretValues,
	isPlaceholder,
	maskSourceSecret,
	redactSecretValues,
} from "./secretValues"

// the Cargo files that can name a registry or a git dependency, in any folder
const CARGO_ADDRESS_FILE_PATTERN = /(?:^|\/)(?:Cargo\.(?:toml|lock)|\.cargo\/(?:config|credentials)(?:\.toml)?)$/i

// an address in a Python package file. it starts at its scheme, after any source prefix as in git+https
const PYTHON_ADDRESS_PATTERN = toAddressPattern(/https?:\/\//)

// the name of a setting that can hold a credential in a file of a .cargo folder: a registry's token or secret key, or a
// proxy's address, which can hold a password. a longer name that ends in one of them counts, as in
// CARGO_REGISTRY_TOKEN. the name value counts, because a table of an env setting holds the setting's text under it. a
// quoted name with an escape counts too, because the escape can spell any of the names
const CARGO_CREDENTIAL_NAME_PATTERN =
	/(?:(?<![\w-])(?:[\w-]*(?:token|secret[-_]key|proxy)|value)["']?|"[^"\\\r\n]*\\[^"\r\n]*")/

// the value after its opening quote, up to its closing quote. a value that is never closed ends with its line, or with
// the file after three quotes. a value of any length counts, because the name alone says that it is a credential.
// each alternative matches a character in one way and needs nothing after it, so a hostile value is read once
const CARGO_CREDENTIAL_VALUE_PATTERN =
	/(?<=""")(?:\\[\s\S]|(?!""")[^\\])+|(?<=''')(?:(?!''')[\s\S])+|(?<=")(?:\\.|[^"\\\r\n])+|(?<=')[^'\r\n]+/

// a credential's setting, as the text up to the opening quote and the value
const CARGO_CREDENTIAL_PATTERN = new RegExp(
	`(${CARGO_CREDENTIAL_NAME_PATTERN.source}\\s*=\\s*(?:"""|'''|"|'))(${CARGO_CREDENTIAL_VALUE_PATTERN.source})`,
	"gi",
)

// the Maven and Gradle files that can name a repository beside the build files that Tech Stack reads: the settings of
// both wrappers, and a version catalog of any name
const JVM_ADDRESS_FILE_PATTERN = /(?:-wrapper\.properties|\.versions\.toml)$/i

// the first element of a Maven settings file, which can have any name
const MAVEN_SETTINGS_PATTERN = /<settings(?:Security)?[\s>]/

// a credential's setting in a gradle.properties file and a credential's element in a Maven file, as the text up to the
// value and the value. a header of a Maven server holds its token in the value element after its name. the name alone
// says that the value is a credential, so a value of any length counts. each name has a length limit, so a hostile file
// is read in linear time
const GRADLE_CREDENTIAL_PATTERN =
	/^([ \t]*[\w.-]*(?:passw(?:or)?d|pwd|passphrase|secret|token|(?:access|api|private|secret|signing)[\w.-]{0,40}key)(?:[ \t]*[=:][ \t]*|[ \t]+))(\S(?:\\\r?\n|[^\r\n])*)/gim
const MAVEN_CREDENTIAL_PATTERN =
	/(<(?:password|passphrase|master)>\s*|<name>[^<]{0,80}?(?:authorization|token|key)[^<]{0,80}<\/name>\s*<value>\s*)([^<\s][^<]*)/gi

// Share one masked view per pinned snapshot and visibility across prompts and discard it with the input.
const privateMaskedSnapshotCache = new WeakMap<Map<string, string>, Map<string, string>>()
const publicMaskedSnapshotCache = new WeakMap<Map<string, string>, Map<string, string>>()

// what the masked view depends on beside the files
type RedactInspectionModelFilesOptions = {
	// whether the repository is private. a caller that does not know the visibility leaves it out, which means private
	isPrivateRepository?: boolean
}

/**
 * Returns the files as a model may read them. Every kind's view masks a Python package file's index credentials, and
 * the private addresses and credential settings of a Cargo, Maven or Gradle file. A Security or Performance view also
 * masks each secret value of the snapshot.
 */
export function redactInspectionModelFiles(
	inspectionKind: InspectionKind,
	selectionFiles: Map<string, string>,
	snapshotFiles = selectionFiles,
	{ isPrivateRepository = true }: RedactInspectionModelFilesOptions = {},
): Map<string, string> {
	if (inspectionKind !== "security" && inspectionKind !== "performance") {
		return maskDependencyFiles({ selectionFiles, isPrivateRepository })
	}
	// read the cache of the same visibility. a public repository's view keeps addresses that a private one masks
	const maskedSnapshotCache = isPrivateRepository ? privateMaskedSnapshotCache : publicMaskedSnapshotCache
	const cachedFiles = snapshotFiles === selectionFiles ? maskedSnapshotCache.get(selectionFiles) : undefined
	if (cachedFiles) {
		return cachedFiles
	}
	// Mask copies even when a different file is the only place naming the credential.
	const secretValues = [...new Set(findFileSecretValues(snapshotFiles, snapshotFiles.keys()))].sort(
		(firstSecret, secondSecret) => secondSecret.length - firstSecret.length,
	)
	const maskedFiles = new Map(maskDependencyFiles({ selectionFiles, isPrivateRepository }))
	maskKnownValues(maskedFiles, secretValues)
	if (snapshotFiles === selectionFiles) {
		maskedSnapshotCache.set(selectionFiles, maskedFiles)
	}
	return maskedFiles
}

// the selected files and whether their repository is private
type MaskDependencyFilesOptions = { selectionFiles: Map<string, string>; isPrivateRepository: boolean }

// keep private index credentials and private addresses out of tools while preserving local verification
function maskDependencyFiles({ selectionFiles, isPrivateRepository }: MaskDependencyFilesOptions): Map<string, string> {
	let modelFiles = selectionFiles
	// mask the Python package files and the Cargo, Maven and Gradle files
	for (const [filePath, fileText] of selectionFiles) {
		const maskedText = maskDependencyFileText({ filePath, fileText, isPrivateRepository })
		if (maskedText !== fileText) {
			// Copy the selection only when a value needs masking.
			if (modelFiles === selectionFiles) {
				modelFiles = new Map(selectionFiles)
			}
			modelFiles.set(filePath, maskedText)
		}
	}
	return modelFiles
}

// one file's path and text and whether its repository is private
type MaskDependencyFileTextOptions = { filePath: string; fileText: string; isPrivateRepository: boolean }

// mask a Python package file's index credentials, and the private addresses and credential settings of a Cargo, Maven
// or Gradle file. return any other file as it is
function maskDependencyFileText({ filePath, fileText, isPrivateRepository }: MaskDependencyFileTextOptions): string {
	// mask a Python package file by the Python rule
	if (isPythonPackageFile(filePath)) {
		return maskRegistryText(fileText)
	}

	// mask a Maven or Gradle file, and return a file that is not a Cargo file either as it is
	if (isJvmAddressFile(filePath, fileText)) {
		return maskDependencyAddresses({
			unmaskedText: maskJvmCredentials(filePath, fileText),
			publicHosts: MAVEN_PUBLIC_HOSTS,
			shouldKeepGitHubAddresses: !isPrivateRepository,
		})
	}
	if (!CARGO_ADDRESS_FILE_PATTERN.test(filePath)) {
		return fileText
	}

	// a crate can have the name token in a manifest or a lockfile, so only a file of a .cargo folder names a credential
	const isCargoFolderFile = /(?:^|\/)\.cargo\//i.test(filePath)
	const textWithoutCredentials = isCargoFolderFile ? maskCargoCredentials(fileText) : fileText

	// keep a github.com repository address only for a public repository
	return maskDependencyAddresses({
		unmaskedText: textWithoutCredentials,
		publicHosts: CARGO_PUBLIC_HOSTS,
		shouldKeepGitHubAddresses: !isPrivateRepository,
	})
}

// mask the value of each setting whose name says that it can hold a credential
function maskCargoCredentials(fileText: string): string {
	return fileText.replace(
		CARGO_CREDENTIAL_PATTERN,
		(_setting, settingStart: string, credential: string) => `${settingStart}${maskSourceSecret(credential)}`,
	)
}

// check whether a file is a Maven or Gradle file that can name a repository
function isJvmAddressFile(filePath: string, fileText: string): boolean {
	return (
		isJvmBuildFile(filePath) ||
		isGradleScript(filePath) ||
		JVM_ADDRESS_FILE_PATTERN.test(filePath) ||
		(/\.xml$/i.test(filePath) && MAVEN_SETTINGS_PATTERN.test(fileText))
	)
}

// mask the credentials of a Maven or Gradle file. a package can have the name token in a version catalog or a lockfile,
// so neither of them names a credential
function maskJvmCredentials(filePath: string, fileText: string): string {
	if (!/\.(?:xml|properties|gradle|kts)$/i.test(filePath)) {
		return fileText
	}

	// mask the values whose names are enough in the file's type, but keep a reference such as ${env.NEXUS_PASSWORD}. then
	// mask the secret-shaped values of any file
	const isGradleProperties = /(?:^|\/)gradle\.properties$/.test(filePath)
	const credentialPattern = isGradleProperties ? GRADLE_CREDENTIAL_PATTERN : MAVEN_CREDENTIAL_PATTERN
	const textWithoutSettings = fileText.replace(
		credentialPattern,
		(setting: string, settingStart: string, credential: string) =>
			isPlaceholder(credential) ? setting : `${settingStart}${maskSourceSecret(credential)}`,
	)
	return redactSecretValues(textWithoutSettings, findSecretValues(textWithoutSettings, filePath))
}

// hide a continued registry URL even if the line breaks split its scheme or user information
function maskRegistryText(fileText: string): string {
	return maskAcrossContinuedLines(fileText, (searchedText) =>
		searchedText.replace(PYTHON_ADDRESS_PATTERN, (registryUrl) =>
			/[@?#]/.test(registryUrl) ? ADDRESS_MASK : registryUrl,
		),
	)
}

function maskKnownValues(maskedFiles: Map<string, string>, secretValues: string[]): void {
	const collectMemory = createMemoryCollection()
	let escapedPatterns: string[] = []
	let patternLength = 0
	function applyPatterns(): void {
		if (!escapedPatterns.length) {
			return
		}
		// match only escaped literal credentials and collect garbage after each file's replacement
		const secretPattern = new RegExp(escapedPatterns.join("|"), "g")
		for (const [filePath, fileText] of maskedFiles) {
			const maskedText = fileText.replace(secretPattern, (matchedValue) => maskSourceSecret(matchedValue))
			if (fileText !== maskedText) {
				maskedFiles.set(filePath, maskedText)
			}
			collectMemory()
		}
		// Release the compiled batch before collecting more literals.
		escapedPatterns = []
		patternLength = 0
	}
	for (const secretValue of secretValues) {
		// Bound compiled patterns, including unusually long private keys.
		const escapedSecret = RegExp.escape(secretValue)
		if (patternLength + escapedSecret.length > 32000) {
			applyPatterns()
		}
		if (escapedSecret.length > 32000) {
			for (const [filePath, fileText] of maskedFiles) {
				if (fileText.includes(secretValue)) {
					maskedFiles.set(
						filePath,
						fileText.replaceAll(secretValue, () => maskSourceSecret(secretValue)),
					)
				}
			}
			continue
		}
		// Keep each expression within the compiler limit.
		escapedPatterns.push(escapedSecret)
		patternLength += escapedSecret.length
	}
	applyPatterns()
}

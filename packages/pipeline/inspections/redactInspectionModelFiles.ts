// the files as a model may read them: no package file shows a private server's name or a credential, and a Security or
// Performance view shows no secret value of the snapshot
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { type PackageRepository, toModelPackageTexts } from "./dependencyAddresses"
import { isPlainWordSecret } from "./namedSecrets"
import { readPackageText } from "./packageServerFiles"
import { findSecretValues, maskPlainWords, maskSourceSecret, sortLongestFirst } from "./secretValues"
import { swiftMasks } from "./swiftSettings"

// a snapshot's package files as a model may read them, and the real name of each placeholder in them
type ModelPackageFiles = { packageFiles: ReadonlyMap<string, string>; realNames: ReadonlyMap<string, string> }

// share one view for each pinned snapshot and repository across prompts, and drop it with the snapshot
const packageFilesCache = new WeakMap<ReadonlyMap<string, string>, Map<string, ModelPackageFiles>>()
const maskedSnapshotCache = new WeakMap<ReadonlyMap<string, string>, Map<string, Map<string, string>>>()

type RedactInspectionModelFilesOptions = {
	inspectionKind: InspectionKind
	// the files that a step sends
	selectionFiles: Map<string, string>
	// every file of the snapshot, because any of them can name a server or a secret that a selected file repeats
	snapshotFiles: Map<string, string>
	repository: PackageRepository
}

/**
 * Returns the selected files as a model may read them. Every kind's view has a placeholder for each private package
 * server and no credential of a package file. A Security or Performance view also masks each secret value of the
 * snapshot.
 */
export function redactInspectionModelFiles({
	inspectionKind,
	selectionFiles,
	snapshotFiles,
	repository: packageRepository,
}: RedactInspectionModelFilesOptions): Map<string, string> {
	if (inspectionKind !== "security" && inspectionKind !== "performance") {
		return toPackageFileView({ selectionFiles, snapshotFiles, repository: packageRepository })
	}

	// return the shared view of a whole snapshot
	const repositoryKey = toRepositoryKey(packageRepository)
	const cachedViews = maskedSnapshotCache.getOrInsertComputed(snapshotFiles, () => new Map())
	const cachedFiles = snapshotFiles === selectionFiles ? cachedViews.get(repositoryKey) : undefined
	if (cachedFiles) {
		return cachedFiles
	}

	// mask copies even if a different file is the only one that names the credential
	const { credentialValues, plainWordsByPath } = readSecretValues(snapshotFiles)
	const maskedFiles = new Map(toPackageFileView({ selectionFiles, snapshotFiles, repository: packageRepository }))
	maskKnownValues(maskedFiles, credentialValues)

	// then mask the words of each file in that file alone
	for (const [filePath, plainWords] of plainWordsByPath) {
		const fileText = maskedFiles.get(filePath)
		if (fileText) {
			maskedFiles.set(filePath, maskPlainWords(fileText, plainWords))
		}
	}

	// share the view of a whole snapshot
	if (snapshotFiles === selectionFiles) {
		cachedViews.set(repositoryKey, maskedFiles)
	}
	return maskedFiles
}

/**
 * Returns a snapshot's files as a person may read them. Each server keeps its name, and no package file holds a
 * credential.
 */
export function hidePackageFileCredentials(snapshotFiles: Map<string, string>): Map<string, string> {
	// read them as a public repository's files, which have no placeholders
	const publicRepository: PackageRepository = { githubRepositoryId: 0, visibility: "public" }
	return toPackageFileView({ selectionFiles: snapshotFiles, snapshotFiles, repository: publicRepository })
}

/**
 * Returns the real name of each placeholder that a model can read in a snapshot.
 */
export function readServerNames(
	snapshotFiles: Map<string, string>,
	packageRepository: PackageRepository,
): ReadonlyMap<string, string> {
	return readModelPackageFiles(snapshotFiles, packageRepository).realNames
}

// return the selected files with a model's view of each package file. return the same map if nothing changes
function toPackageFileView({
	selectionFiles,
	snapshotFiles,
	repository: packageRepository,
}: Omit<RedactInspectionModelFilesOptions, "inspectionKind">): Map<string, string> {
	const { packageFiles } = readModelPackageFiles(snapshotFiles, packageRepository)
	const masks = swiftMasks(snapshotFiles)
	const changedFiles = [...packageFiles].filter(([filePath]) => selectionFiles.has(filePath))
	if (!masks.length) {
		// Preserve the selection when no credential changed.
		return changedFiles.length ? new Map([...selectionFiles, ...changedFiles]) : selectionFiles
	}
	const result = new Map([...selectionFiles, ...changedFiles])
	maskKnownValues(result, masks)
	return result
}

// read the package files of a snapshot once, and keep the ones that a model reads differently
function readModelPackageFiles(
	snapshotFiles: ReadonlyMap<string, string>,
	packageRepository: PackageRepository,
): ModelPackageFiles {
	const cachedFiles = packageFilesCache.getOrInsertComputed(snapshotFiles, () => new Map())
	return cachedFiles.getOrInsertComputed(toRepositoryKey(packageRepository), () => {
		const packageFiles = [...snapshotFiles].flatMap(([filePath, fileText]) => {
			const packageText = readPackageText(filePath, fileText)
			return packageText ? [{ filePath, packageText }] : []
		})

		// read all of them together, because one file can name the host that another one gives an address
		const { modelTexts, realNames } = toModelPackageTexts(
			packageFiles.map(({ packageText }) => packageText),
			packageRepository,
		)
		const modelFiles = packageFiles.map(({ filePath }, i): [string, string] => [filePath, modelTexts[i] ?? ""])
		return {
			packageFiles: new Map(modelFiles.filter(([filePath, modelText]) => modelText !== snapshotFiles.get(filePath))),
			realNames,
		}
	})
}

// a public repository's view keeps addresses that a private one replaces, and each repository has its own placeholders
function toRepositoryKey(packageRepository: PackageRepository): string {
	return `${packageRepository.githubRepositoryId}:${packageRepository.visibility}`
}

// the secret values of a snapshot that are no words, longest first, and the words by the file that sets each one. a
// word such as admin is a password in one file and an ordinary name in the others
type SnapshotSecretValues = { credentialValues: string[]; plainWordsByPath: Map<string, string[]> }

function readSecretValues(snapshotFiles: ReadonlyMap<string, string>): SnapshotSecretValues {
	const collectMemory = createMemoryCollection()
	const credentialValues = new Set<string>()
	const plainWordsByPath = new Map<string, string[]>()
	for (const [filePath, fileText] of snapshotFiles) {
		// split the values of a file
		const secretValues = findSecretValues(fileText, filePath)
		const plainWords = secretValues.filter(isPlainWordSecret)
		if (plainWords.length) {
			plainWordsByPath.set(filePath, plainWords)
		}

		// the credentials of every file go into one set
		for (const secretValue of secretValues) {
			if (!isPlainWordSecret(secretValue)) {
				credentialValues.add(secretValue)
			}
		}

		// collect garbage after each file's search
		collectMemory()
	}
	return { credentialValues: sortLongestFirst([...credentialValues]), plainWordsByPath }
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

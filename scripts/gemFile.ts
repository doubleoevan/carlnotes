// read the Ruby files of a gem's newest release on RubyGems.org. a gem is a tar archive that holds a description of the
// release and a second archive with its files
import { posix } from "node:path"
import type { NeededGem } from "@carlnotes/pipeline/inspections/gemfileLock"
import { type GemRelease, readGemReleases } from "@carlnotes/pipeline/inspections/rubyGemsRegistry"
import { compareGemVersions, isStableGemVersion } from "@carlnotes/pipeline/inspections/rubyGemVersions"
import { runWithRetries } from "@carlnotes/server/retry"

const GEM_FILES_URL = "https://rubygems.org/gems"

// Rails loads this folder of a gem beside the folders that `require` looks in
const APP_FOLDER = "app/"

// a longer file holds generated code, such as a client for every call of a cloud service
const MAX_FILE_BYTES = 400_000

// the list of the folders that `require` looks in, one on each line. a description with no list has `lib`
const REQUIRE_FOLDERS_PATTERN = /^require_paths:\n((?:- .*\n)+)/m
const DEFAULT_REQUIRE_FOLDER = "lib/"

/** The newest release of a gem with its Ruby files. */
export type GemFiles = {
	gemName: string
	gemVersion: string
	neededGems: NeededGem[]
	// the folders that `require` looks in, each with the slash at its end. the gem's own root is an empty text
	requireFolders: string[]
	// the Ruby files below these folders and below `app`, by path
	rubyFiles: Map<string, string>
}

/**
 * Reads the newest stable release of a gem, or its newest prerelease if it has no other. Returns undefined for a gem
 * with no release.
 */
export async function readGemFiles(gemName: string): Promise<GemFiles | undefined> {
	const gemReleases = await readGemReleases(gemName)
	const stableReleases = gemReleases.filter(({ gemVersion }) => isStableGemVersion(gemVersion))
	const [newestRelease] = (stableReleases.length ? stableReleases : gemReleases).toSorted(
		(firstRelease, secondRelease) => compareGemVersions(secondRelease.gemVersion, firstRelease.gemVersion),
	)
	if (!newestRelease) {
		return undefined
	}

	// open the archive and the two files in it
	const { gemVersion, neededGems } = newestRelease
	const releaseFiles = await new Bun.Archive(await downloadGem(gemName, newestRelease)).files()
	const [descriptionBytes, contentBytes] = await Promise.all(
		["metadata.gz", "data.tar.gz"].map((releasePath) => releaseFiles.get(releasePath)?.bytes()),
	)
	if (!descriptionBytes || !contentBytes) {
		throw new Error(`${gemName} ${gemVersion} is no gem`)
	}

	// read the Ruby files that an app can load
	const requireFolders = listRequireFolders(new TextDecoder().decode(Bun.gunzipSync(descriptionBytes)))
	const isLoaded = (filePath: string): boolean =>
		filePath.endsWith(".rb") &&
		[...requireFolders, APP_FOLDER].some((loadedFolder) => filePath.startsWith(loadedFolder))
	const gemFiles = await new Bun.Archive(contentBytes).files()
	const rubyFiles = new Map<string, string>()
	for (const [archivePath, archivedFile] of gemFiles) {
		// some gems were packed with a dot before each path
		const filePath = archivePath.replace(/^\.\//, "")
		if (isLoaded(filePath) && archivedFile.size <= MAX_FILE_BYTES) {
			rubyFiles.set(filePath, await archivedFile.text())
		}
	}
	return { gemName, gemVersion, neededGems, requireFolders, rubyFiles }
}

function downloadGem(gemName: string, { gemVersion, platformName }: GemRelease): Promise<Uint8Array<ArrayBuffer>> {
	// a release that is built for each platform has the platform in the name of its file
	const gemUrl = `${GEM_FILES_URL}/${[gemName, gemVersion, platformName].filter(Boolean).join("-")}.gem`
	return runWithRetries({
		attempts: 4,
		delayMs: 2_000,
		runAttempt: async () => {
			const gemResponse = await fetch(gemUrl)
			if (!gemResponse.ok) {
				throw new Error(`${gemUrl} returned HTTP ${gemResponse.status}`)
			}
			return gemResponse.bytes()
		},
	})
}

function listRequireFolders(descriptionText: string): string[] {
	// YAML quotes the dot that stands for the root of the gem
	const [, folderLines = ""] = descriptionText.match(REQUIRE_FOLDERS_PATTERN) ?? []
	const folderNames = folderLines.split("\n").flatMap((folderLine) => folderLine.match(/^- ["']?([^"']+)/)?.[1] ?? [])
	const requireFolders = folderNames.map((folderName) => posix.join(folderName, "/").replace(/^\.\//, ""))
	return requireFolders.length ? requireFolders : [DEFAULT_REQUIRE_FOLDER]
}

// list the files that Composer loads for every request of a PHP project. no autoload rule leads from a function to its
// file, so every batch of a split read holds the files that the `files` rule names
import { posix } from "node:path"
import { z } from "zod"
import { isComposerManifest } from "./packageManifestPaths"

// how many characters the loaded files may add to every batch. a repository could name every file that it has
const MAX_LOADED_CHARACTERS = 2_000_000

// the `files` rule of an autoload section. a section with another shape loads nothing
const autoloadSectionSchema = z.object({ files: z.array(z.string()) }).catch({ files: [] })
const composerAutoloadSchema = z.object({ autoload: autoloadSectionSchema, "autoload-dev": autoloadSectionSchema })

/**
 * Lists the selected files that Composer loads for every request, up to the limit.
 */
export function listComposerLoadedFiles(selectedFiles: ReadonlyMap<string, string>): Map<string, string> {
	const loadedFiles = new Map<string, string>()
	let loadedCharacterCount = 0
	for (const [manifestPath, manifestText] of selectedFiles) {
		if (!isComposerManifest(manifestPath)) {
			continue
		}

		// add each file that still fits below the limit. any other one is read in its own batch alone
		for (const loadedPath of readLoadedPaths(manifestPath, manifestText)) {
			const fileText = selectedFiles.get(loadedPath)
			if (fileText === undefined || loadedCharacterCount + fileText.length > MAX_LOADED_CHARACTERS) {
				continue
			}

			// count each file once
			loadedCharacterCount += loadedFiles.has(loadedPath) ? 0 : fileText.length
			loadedFiles.set(loadedPath, fileText)
		}
	}
	return loadedFiles
}

// read the paths that the `files` rules of one composer.json name
function readLoadedPaths(manifestPath: string, manifestText: string): string[] {
	try {
		const { autoload: productionAutoload, "autoload-dev": developmentAutoload } = composerAutoloadSchema.parse(
			JSON.parse(manifestText),
		)
		return [...productionAutoload.files, ...developmentAutoload.files].map((loadedPath) =>
			posix.join(posix.dirname(manifestPath), loadedPath),
		)
	} catch {
		// load nothing from a file that is no valid JSON
		return []
	}
}

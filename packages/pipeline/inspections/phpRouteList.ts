// the references that a widened read follows from a PHP route list, such as Laravel's routes/web.php. it names the
// controller of every route, so following each reference would read the whole application
import { isPhpPath } from "./inspectionFileRules"
import type { StoredInspectionMapFile } from "./inspectionRepositoryMap"

// what a route runs: a class in a folder of controllers or named as one, or a template
const ENDPOINT_PATH_PATTERN = /(?:^|\/)Controllers?\/|Controller\.php$|\.blade\.php$/

type ListFollowedReferencesOptions = {
	mapFile: StoredInspectionMapFile | undefined
	isFileChanged: boolean
	// the files that led the read to the file
	reachedPaths: ReadonlySet<string>
}

/**
 * Returns the references that a read follows from a file. An unchanged route list leaves out its controllers and
 * templates, because a change of one does not reach the others. A changed middleware reaches all of them.
 */
export function listFollowedReferences({
	mapFile,
	isFileChanged,
	reachedPaths,
}: ListFollowedReferencesOptions): string[] {
	// follow every other file in full
	const {
		path: filePath = "",
		routes: routeLines = [],
		symbols: fileSymbols = [],
		references: referencedPaths = [],
	} = mapFile ?? {}
	if (isFileChanged || !routeLines.length || fileSymbols.length || !isPhpPath(filePath)) {
		return referencedPaths
	}

	// keep the middleware of the list
	const middlewarePaths = referencedPaths.filter((referencedPath) => !ENDPOINT_PATH_PATTERN.test(referencedPath))
	return middlewarePaths.some((middlewarePath) => reachedPaths.has(middlewarePath)) ? referencedPaths : middlewarePaths
}

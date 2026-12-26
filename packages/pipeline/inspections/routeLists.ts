// the references that a widened read follows from a route list, such as Laravel's routes/web.php and the config/routes.rb
// of Rails. it names the controller of every route, so following each reference would read the whole application
import { isPhpPath } from "./inspectionFileRules"
import type { StoredInspectionMapFile } from "./inspectionRepositoryMap"
import { isRubyPath } from "./rubyFilePaths"

// what a route runs: a class in a folder of controllers or actions or named as a controller, or a template. a file in a
// folder of routes is another part of the list
const ENDPOINT_PATH_PATTERN =
	/(?:^|\/)(?:actions|controllers?|routes)\/|(?:Controller\.php|_controller\.rb|\.blade\.php)$/i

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
	const canListRoutes = isPhpPath(filePath) || isRubyPath(filePath)
	if (isFileChanged || !routeLines.length || fileSymbols.length || !canListRoutes) {
		return referencedPaths
	}

	// keep the middleware of the list, and the constraints that Rails asks before a route
	const middlewarePaths = referencedPaths.filter((referencedPath) => !ENDPOINT_PATH_PATTERN.test(referencedPath))
	return middlewarePaths.some((middlewarePath) => reachedPaths.has(middlewarePath)) ? referencedPaths : middlewarePaths
}

// the C# files that a tool writes. a person cannot act on a Quality lead for one, and the package uses in one come after
// the uses in all other files
import { readLeadingComments } from "./inspectionClonePairs"
import { isCsharpPath } from "./inspectionFileRules"

// the using and the base class of a migration that Entity Framework's tool writes. a person writes the migrations of
// other libraries, also those in a folder of migrations
const MIGRATION_USING_PATTERN = /\busing\s+(?:Microsoft\.EntityFrameworkCore|System\.Data\.Entity)\.Migrations\s*;/
const MIGRATION_CLASS_PATTERN = /\bclass\s+\w+\s*:\s*(?:[\w.]+\.)?(?:Db)?Migration\b/

/**
 * Checks whether a tool wrote a C# file: its first comment says so, or the file is an Entity Framework migration.
 */
export function isGeneratedCsharp(filePath: string, fileText: string): boolean {
	if (!isCsharpPath(filePath)) {
		return false
	}

	// take the marker from the comments before the code alone. a comment further down can name another file
	return (
		/<auto-?generated/i.test(readLeadingComments(fileText)) ||
		(MIGRATION_USING_PATTERN.test(fileText) && MIGRATION_CLASS_PATTERN.test(fileText))
	)
}

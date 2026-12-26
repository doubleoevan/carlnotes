// where a file declares the symbol that a report names, from the source reader's map
import type { LineRange } from "@carlnotes/contracts/inspectionFindings"
import { isSyntaxLanguage, type SourceReaderFile } from "@carlnotes/contracts/sourceReader"
import { holdsSymbolName } from "./inspectionFindingFingerprint"

// a file's map entry and the symbol name that a report names in the file
export type ReadSymbolRangesOptions = { mapFile: SourceReaderFile | undefined; symbolName: string }

/**
 * Returns the lines of the name's declarations with comments and decorators. A file not read as syntax has no lines.
 */
export function readSymbolRanges({ mapFile, symbolName }: ReadSymbolRangesOptions): LineRange[] {
	if (!mapFile || !isSyntaxLanguage(mapFile.language)) {
		return []
	}

	// find the declarations of the last name segment and prefer those inside the container that the report names. a Ruby
	// container can have its modules in front, as Admin::ReportsController has
	const namedSymbols = mapFile.symbols.filter(({ name }) => holdsSymbolName({ text: name, symbolName }))
	const qualifiedSymbols = namedSymbols.filter(
		({ name, container }) => container !== undefined && container.split("::").at(-1) === toQualifier(symbolName, name),
	)
	return (qualifiedSymbols.length ? qualifiedSymbols : namedSymbols).map(({ startLine, line, endLine }) => ({
		startLine: startLine ?? line,
		endLine,
	}))
}

// the name just before the last segment, as `OrderService` of `OrderService.listOrders` or `(*OrderService).ListOrders`
function toQualifier(symbolName: string, lastSegment: string): string | undefined {
	return symbolName
		.slice(0, -lastSegment.length)
		.match(/[\w$]+/g)
		?.at(-1)
}

import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingType } from "@carlnotes/contracts/inspectionKinds"
import type { SourceReaderFile } from "@carlnotes/contracts/sourceReader"
import { repeatedClientLookups, routeHandlers } from "./mappedCalls"

export type FileReadHint = {
	kind: InspectionKind
	line: number
	check: string
	subject: string
	findingType?: InspectionFindingType
}

// Locate claims about a predicate without assuming the comment is wrong.
function commentHints(lines: string[]): FileReadHint[] {
	const hints: FileReadHint[] = []
	for (const [index, line] of lines.entries()) {
		if (!/^\s*(?:\/\/|\/\*|\*|#|--)\s*.*\b(?:always|never|only|must|cannot|shall|unless)\b/i.test(line)) {
			continue
		}
		// Attach the claim to the first predicate in the following statement or declaration.
		const next = lines.slice(index + 1, index + 4).join("\n")
		if (/\b(?:if|unless|switch|case|match|when|return|yield)\b[^\n]*(?:[!=]==?|[<>]=|\b(?:true|false)\b)/i.test(next)) {
			hints.push({
				kind: "quality",
				line: index + 1,
				check: "sourceCommentMatchesPredicate",
				subject: "namingAndComments",
				findingType: "moduleNamingAndComments",
			})
		}
	}
	return hints
}

// Point at the function whose implementation determines what the route permits.
export function fileReadHints(file: SourceReaderFile, text: string, kinds: InspectionKind[]): FileReadHint[] {
	const lines = text.split("\n")
	const hints = kinds.includes("quality") ? commentHints(lines) : []
	// Mark each delegated item lookup as a question until the client can be inspected.
	if (kinds.includes("performance") && file.language === "go" && text.includes("range")) {
		for (const line of repeatedClientLookups(file, text)) {
			hints.push({
				kind: "performance",
				line,
				check: "checkPerItemClientCall",
				subject: "databaseQueries",
				findingType: "nPlusOneQuery",
			})
		}
	}
	// Keep permission checks independent of the current Inspection kind.
	if (!kinds.includes("security") || !file.routes.length) {
		return hints
	}
	const resolve = routeHandlers(file)
	// Use only registrations and unique declarations parsed in this same file.
	const locations = new Set(file.routes.map((line) => resolve(lines[line - 1] ?? "")))
	for (const line of locations) {
		if (line) {
			hints.push({
				kind: "security",
				line,
				check: "permissionInHandler",
				subject: "accessControl",
				findingType: "missingAuthorization",
			})
		}
	}
	return hints
}

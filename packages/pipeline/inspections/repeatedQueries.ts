// find the findings that report one query twice. the repository map proves every call between a finding's line and the
// query
import type { LineRange } from "@carlnotes/contracts/inspectionFindings"
import { primarySites } from "./forwardingOwners"
import { toFileLines } from "./inspectionFindingFingerprint"
import type { CitedSite } from "./inspectionFindingReports"
import type { SnapshotEvidence } from "./inspectionGuidanceEvidence"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// how many calls lead at most from a finding's line to the function that runs its query
const MAX_CALLS_TO_QUERY = 3

// the mapped symbols that a line can call
const CALLED_SYMBOL_KINDS = ["function", "method", "variable"]

// the words in a call's arguments that limit the query from outside. a number limits it too
const LIMIT_WORDS = "limit page offset cursor take top first max maximum size batch count".split(" ")

// Drizzle's distinct selects. the repository map leaves them out of a file's queries
const DISTINCT_SELECT_PATTERN = /\.selectDistinct(?:On)?\s*\(/

// a call of a function by its name alone or of a method on the object itself
const LOCAL_CALL_PATTERN = /(?<![\w$.>:])(?:(?:this|self)\.|\$this->)?([A-Za-z_]\w*)\s*\(/g

// a line that continues the call chain of the line above it. three dots spread a value instead
const CHAINED_LINE_PATTERN = /^\s*(?:\??\.(?!\.)|->|::)/

// a line that closes a bracket of its statement, and a comment
const CLOSING_LINE_PATTERN = /^\s*(?:[)\]}]|\/[/*]|[*#])/

// what the comparison reads of a reported or a stored finding
export type QueryFinding = Pick<VerifiedInspectionFinding, "findingType" | "filePath" | "focusLine" | "qualityEvidence">

// the snapshot and its repository map
type QueryEvidence = Pick<SnapshotEvidence, "mapFilesByPath"> & { snapshotFiles: ReadonlyMap<string, string> }

// lines of a snapshot file. a function's first line is the one with its name
type FileRange = LineRange & { path: string }

// what the snapshot tells about a line
type CallGraph = {
	// whether the statement around it runs a query
	runsQuery: (site: CitedSite) => boolean
	// the file and the line of this query, or the first line of a statement without one
	toQueryKey: (site: CitedSite) => string
	// the functions that it calls without a limit, with the functions that these call in turn
	listCalledFunctions: (site: CitedSite) => FileRange[]
}

/**
 * Checks whether two of the findings can report the same query.
 */
export function hasSeveralQueries(inspectionFindings: readonly Pick<QueryFinding, "findingType">[]): boolean {
	return inspectionFindings.filter(isQueryFinding).length > 1
}

/**
 * Returns the finding at the query for each finding that reports the same query again, at another line of its statement
 * or at a line that calls the function around it without a limit. A caller stays out if it cites a query that no
 * finding at its queries mentions.
 */
export function findRepeatedQueries<Finding extends QueryFinding>(
	inspectionFindings: readonly Finding[],
	evidence: QueryEvidence,
): Map<Finding, Finding> {
	const callGraph = readCallGraph(evidence)
	const queryFindings = inspectionFindings
		.filter(isQueryFinding)
		.toSorted((firstFinding, secondFinding) => firstFinding.focusLine - secondFinding.focusLine)

	// keep the first finding of each query, and the functions that each other finding's line calls
	const repeatedQueries = new Map<Finding, Finding>()
	const findingsByQuery = new Map<string, Finding>()
	const calledFunctionsByCaller = new Map<Finding, FileRange[]>()
	for (const queryFinding of queryFindings) {
		// a line that runs no query and calls a mapped function belongs to a caller
		const focusSite = toFocusSite(queryFinding)
		const calledFunctions = callGraph.runsQuery(focusSite) ? [] : callGraph.listCalledFunctions(focusSite)
		if (calledFunctions.length) {
			calledFunctionsByCaller.set(queryFinding, calledFunctions)
			continue
		}
		// a second finding at one query repeats the first
		const firstFinding = findingsByQuery.getOrInsertComputed(callGraph.toQueryKey(focusSite), () => queryFinding)
		if (firstFinding !== queryFinding) {
			repeatedQueries.set(queryFinding, firstFinding)
		}
	}

	// find the query that each caller cites
	for (const [callerFinding, calledFunctions] of calledFunctionsByCaller) {
		const queryFinding = findCitedQuery({ callerFinding, calledFunctions, findingsByQuery, callGraph })
		if (queryFinding) {
			repeatedQueries.set(callerFinding, queryFinding)
		}
	}
	return repeatedQueries
}

// the finding at the first query that a caller cites inside the functions it calls, if the findings at its queries
// mention every other query that it cites there
function findCitedQuery<Finding extends QueryFinding>({
	callerFinding,
	calledFunctions,
	findingsByQuery,
	callGraph,
}: {
	callerFinding: Finding
	calledFunctions: FileRange[]
	findingsByQuery: ReadonlyMap<string, Finding>
	callGraph: CallGraph
}): Finding | undefined {
	// the lines that the caller cites inside the functions, and the findings of the queries at these lines
	const citedSites = primarySites(callerFinding).filter((citedSite) =>
		calledFunctions.some((calledFunction) => holdsSite(calledFunction, citedSite)),
	)
	const citedFindings = citedSites.flatMap((citedSite) => findingsByQuery.get(callGraph.toQueryKey(citedSite)) ?? [])

	// these queries, and the queries and statements that their own findings cite
	const querySites = citedFindings.map(toFocusSite)
	const evidenceSites = [...querySites, ...citedFindings.flatMap(primarySites)]
	const evidenceKeys = new Set(evidenceSites.map(callGraph.toQueryKey))

	// allow only these, the first line of a function, and a call on the way to one of the queries
	const isQueryEvidence = (citedSite: CitedSite): boolean =>
		evidenceKeys.has(callGraph.toQueryKey(citedSite)) ||
		calledFunctions.some(({ path, startLine }) => path === citedSite.path && startLine === citedSite.line) ||
		callGraph
			.listCalledFunctions(citedSite)
			.some((calledFunction) => querySites.some((querySite) => holdsSite(calledFunction, querySite)))
	return citedSites.every(isQueryEvidence) ? citedFindings[0] : undefined
}

// the statements, the queries and the calls in the files of a snapshot
function readCallGraph({ snapshotFiles, mapFilesByPath }: QueryEvidence): CallGraph {
	// read each file and each called function once
	const linesByPath = new Map<string, string[]>()
	const readLines = (path: string): string[] =>
		linesByPath.getOrInsertComputed(path, () => toFileLines(snapshotFiles.get(path) ?? ""))
	const functionsBySymbol = new Map<object, FileRange>()

	// the functions that a range calls without a limit. a name that its file declares twice could be either function
	const listDirectCalls = ({ path, startLine, endLine }: FileRange): FileRange[] => {
		const lines = readLines(path)
		const calls = (mapFilesByPath.get(path)?.calls ?? []).filter(({ line }) => startLine <= line && line <= endLine)
		for (let line = startLine; line <= endLine; line++) {
			// add the calls inside the file, which the repository map leaves out
			for (const [, name = ""] of (lines[line - 1] ?? "").matchAll(LOCAL_CALL_PATTERN)) {
				calls.push({ name, path, line })
			}
		}
		return calls.flatMap((call) => {
			// find the one function of this name
			const [calledSymbol, secondSymbol] = (mapFilesByPath.get(call.path)?.symbols ?? []).filter(
				({ name, kind }) => name === call.name && CALLED_SYMBOL_KINDS.includes(kind),
			)
			const callText = lines.slice(call.line - 1, toStatement(lines, call.line).endLine).join("\n")
			if (!calledSymbol || secondSymbol || passesLimit({ callText, functionName: call.name })) {
				return []
			}
			return functionsBySymbol.getOrInsertComputed(calledSymbol, () => ({
				path: call.path,
				startLine: calledSymbol.line,
				endLine: calledSymbol.endLine,
			}))
		})
	}

	// the first line of the statement around a line, and the lines of its queries
	const readStatement = ({ path, line }: CitedSite): { startLine: number; queryLines: number[] } => {
		const lines = readLines(path)
		const { startLine, endLine } = toStatement(lines, line)

		// add the distinct selects to the queries of the map
		const mappedQueryLines = mapFilesByPath.get(path)?.queries ?? []
		const queryLines = lines.slice(startLine - 1, endLine).flatMap((lineText, i) => {
			const isQueryLine = mappedQueryLines.includes(startLine + i) || DISTINCT_SELECT_PATTERN.test(lineText)
			return isQueryLine ? startLine + i : []
		})
		return { startLine, queryLines }
	}

	return {
		runsQuery: (site) => readStatement(site).queryLines.length > 0,
		toQueryKey: ({ path, line }) => {
			// take the last query that starts at the line or above it, because one chain of routes can run several
			const { startLine, queryLines } = readStatement({ path, line })
			const queryLine = queryLines.findLast((statementLine) => statementLine <= line) ?? queryLines[0]
			return JSON.stringify([path, queryLine ?? startLine])
		},
		listCalledFunctions: ({ path, line }) => {
			// follow the calls one step at a time, and each function once
			let calledFunctions = new Set<FileRange>()
			let callingRanges = new Set<FileRange>([{ path, startLine: line, endLine: line }])
			for (let callCount = 0; callCount < MAX_CALLS_TO_QUERY; callCount++) {
				callingRanges = new Set([...callingRanges].flatMap(listDirectCalls)).difference(calledFunctions)
				calledFunctions = calledFunctions.union(callingRanges)
			}
			return [...calledFunctions]
		},
	}
}

export function isQueryFinding({ findingType }: Pick<QueryFinding, "findingType">): boolean {
	return findingType === "unboundedQuery"
}

function toFocusSite({ filePath, focusLine }: QueryFinding): CitedSite {
	return { path: filePath, line: focusLine }
}

function holdsSite({ path, startLine, endLine }: FileRange, citedSite: CitedSite): boolean {
	return path === citedSite.path && startLine <= citedSite.line && citedSite.line <= endLine
}

// check whether a call's arguments hold a number or a word such as limit. a name without a call proves nothing
function passesLimit({ callText, functionName }: { callText: string; functionName: string }): boolean {
	const callStart = new RegExp(`\\b${RegExp.escape(functionName)}\\s*(?:<[^()]*>\\s*)?\\(`).exec(callText)
	if (!callStart) {
		return true
	}

	// read up to the parenthesis that closes the call
	const argumentsText = callText.slice(callStart.index + callStart[0].length)
	let openParentheses = 1
	let argumentsLength = 0
	for (; argumentsLength < argumentsText.length && openParentheses > 0; argumentsLength++) {
		openParentheses += Number(argumentsText[argumentsLength] === "(") - Number(argumentsText[argumentsLength] === ")")
	}

	// split names such as pageSize into words
	const argumentWords = argumentsText.slice(0, argumentsLength).match(/[A-Z]?[a-z]+|[A-Z]+|\d+/g) ?? []
	return argumentWords.some((word) => LIMIT_WORDS.includes(word.toLowerCase()) || /^\d/.test(word))
}

// the statement around a line, from the indentation of the lines
function toStatement(lines: readonly string[], line: number): LineRange {
	const readLine = (lineNumber: number): string => lines[lineNumber - 1] ?? ""
	const toIndentation = (lineNumber: number): number => readLine(lineNumber).search(/\S/)

	// a deeper or blank line belongs to the line above it. at the same depth only a chained call, a closing bracket or a
	// comment does
	const isContinuing = (lineNumber: number, depth: number): boolean => {
		const indentation = toIndentation(lineNumber)
		const isPartOfStatement = [CHAINED_LINE_PATTERN, CLOSING_LINE_PATTERN].some((pattern) =>
			pattern.test(readLine(lineNumber)),
		)
		return indentation < 0 || indentation > depth || (indentation === depth && isPartOfStatement)
	}

	// go up from a chained call to the line that starts the chain
	let startLine = line
	if (CHAINED_LINE_PATTERN.test(readLine(line))) {
		while (startLine > 1 && isContinuing(startLine, toIndentation(line))) {
			startLine--
		}
	}

	// go down to the last line of the statement
	let endLine = startLine
	while (endLine < lines.length && isContinuing(endLine + 1, toIndentation(startLine))) {
		endLine++
	}
	return { startLine, endLine: Math.max(endLine, line) }
}

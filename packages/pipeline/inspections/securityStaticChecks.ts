// The Security inspection's pre-pass: calls to known JavaScript and TypeScript sinks with a value that is not constant,
// and secret-shaped values in any file. Each is an InspectionFindingCandidate.
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import {
	type InspectionFindingCandidate,
	MAX_SUBJECT_CANDIDATES,
	parseSourceFile,
	SCRIPT_PATH_PATTERN,
} from "./inspectionStaticChecks"
import { findSecretValues, toRedactedSecret } from "./secretValues"

// a Security candidate and its check
type SecurityInspectionFindingCandidate = InspectionFindingCandidate<"security">
type SecurityCheckName = SecurityInspectionFindingCandidate["checkName"]

// a syntax node as the walk reads it, and a sink it calls or writes: the check and the name it saw
type SyntaxNode = { type: string; loc?: { start: { line: number } }; [field: string]: unknown }
type SinkCall = { checkName: SecurityCheckName; sinkName: string }

// the subject each check's candidates go under
const CHECK_SUBJECTS: Record<SecurityCheckName, InspectionSubject> = {
	shellCommand: "injection",
	dynamicCode: "injection",
	rawQuery: "injection",
	rawHtml: "injection",
	fileSystemPath: "inputHandling",
	requestUrl: "inputHandling",
	secretShapedValue: "secrets",
}

// the sinks by name: shell commands and file system calls, bare or on their module's object
const SHELL_FUNCTION_NAMES = new Set(["exec", "execSync", "execFile", "execFileSync", "spawn", "spawnSync"])
const SHELL_OBJECT_NAMES = new Set(["child_process", "childProcess", "cp", "Bun"])
const FILE_SYSTEM_FUNCTION_NAMES = new Set([
	"readFile",
	"readFileSync",
	"writeFile",
	"writeFileSync",
	"createReadStream",
	"createWriteStream",
	"unlink",
	"unlinkSync",
	"rm",
	"rmSync",
	"readdir",
	"readdirSync",
])
const FILE_SYSTEM_OBJECT_NAMES = new Set(["fs", "fsp", "fsPromises", "promises"])

// raw query helpers that take any text, query calls that take built text, and properties that render html
const RAW_QUERY_FUNCTION_NAMES = new Set(["$queryRawUnsafe", "$executeRawUnsafe", "raw", "unsafe"])
const QUERY_FUNCTION_NAMES = new Set(["query", "execute"])
const HTML_PROPERTY_NAMES = new Set(["innerHTML", "outerHTML"])

// literal node types whose value is fixed in the source
const CONSTANT_LITERAL_TYPES = new Set([
	"StringLiteral",
	"NumericLiteral",
	"BooleanLiteral",
	"NullLiteral",
	"BigIntLiteral",
	"RegExpLiteral",
])

/**
 * Returns the Security candidates of the pinned files: sink calls with a value that is not constant, and secret-shaped
 * values.
 */
export function runSecurityStaticChecks(snapshotFiles: Map<string, string>): SecurityInspectionFindingCandidate[] {
	// each file's sink calls and secret-shaped values, in line order
	const inspectionFindingCandidates = [...snapshotFiles].flatMap(([filePath, fileText]) =>
		[
			...(SCRIPT_PATH_PATTERN.test(filePath) ? findSinkCalls(filePath, fileText) : []),
			...findSecretShapedValues(filePath, fileText),
		].sort((firstCandidate, secondCandidate) => firstCandidate.line - secondCandidate.line),
	)

	// at most the candidate limit of each subject, the first ones by file and line
	const subjectCandidateCounts = new Map<InspectionSubject, number>()
	return inspectionFindingCandidates.filter(({ subject: inspectionSubject }) => {
		const subjectCandidateCount = (subjectCandidateCounts.get(inspectionSubject) ?? 0) + 1
		subjectCandidateCounts.set(inspectionSubject, subjectCandidateCount)
		return subjectCandidateCount <= MAX_SUBJECT_CANDIDATES
	})
}

// Preserve repeated locations without emitting any unmasked value.
function findSecretShapedValues(filePath: string, fileText: string): SecurityInspectionFindingCandidate[] {
	const toLineNumber = toLineNumberReader(fileText)
	const secretHits: SecurityInspectionFindingCandidate[] = []
	for (const secretValue of findSecretValues(fileText, filePath)) {
		const redactedValue = toRedactedSecret(secretValue)
		// Bound work even for many occurrences of one repeated credential.
		for (
			let matchIndex = fileText.indexOf(secretValue);
			matchIndex !== -1;
			matchIndex = fileText.indexOf(secretValue, matchIndex + secretValue.length)
		) {
			secretHits.push({
				subject: CHECK_SUBJECTS.secretShapedValue,
				path: filePath,
				line: toLineNumber(matchIndex),
				checkName: "secretShapedValue",
				checkObservation: `a secret-shaped value ${redactedValue}`,
			})
			if (secretHits.length === MAX_SUBJECT_CANDIDATES) {
				return secretHits
			}
		}
	}
	return secretHits
}

// the line number of an offset in a text, from one pass over its line breaks and a binary search of their offsets
function toLineNumberReader(fileText: string): (offset: number) => number {
	// the offset each line starts at
	const lineStarts = [0]
	for (
		let lineBreakIndex = fileText.indexOf("\n");
		lineBreakIndex !== -1;
		lineBreakIndex = fileText.indexOf("\n", lineBreakIndex + 1)
	) {
		lineStarts.push(lineBreakIndex + 1)
	}

	// a reader of an offset's line
	return (textOffset) => {
		// the last line start at or before the offset
		let lowLineIndex = 0
		let highLineIndex = lineStarts.length - 1
		while (lowLineIndex < highLineIndex) {
			// keep the half that holds the offset's line start
			const middleLineIndex = Math.ceil((lowLineIndex + highLineIndex) / 2)
			if ((lineStarts[middleLineIndex] ?? 0) <= textOffset) {
				lowLineIndex = middleLineIndex
			} else {
				highLineIndex = middleLineIndex - 1
			}
		}

		// line numbers count from 1
		return lowLineIndex + 1
	}
}

// each sink a source file calls or writes with a value that is not constant. a file the parser cannot read has none
function findSinkCalls(filePath: string, fileText: string): SecurityInspectionFindingCandidate[] {
	// the syntax tree, or none
	let programNode: unknown
	try {
		programNode = parseSourceFile({ path: filePath, text: fileText }).program
	} catch {
		return []
	}

	// every node depth first, with a stack in place of recursion so a deep tree cannot overflow
	const inspectionFindingCandidates: SecurityInspectionFindingCandidate[] = []
	const unwalkedValues: unknown[] = [programNode]
	while (unwalkedValues.length) {
		const walkedValue = unwalkedValues.pop()
		if (!walkedValue || typeof walkedValue !== "object") {
			continue
		}

		// a node's sink is a candidate at its line
		const syntaxNode = toSyntaxNode(walkedValue)
		const sinkCall = syntaxNode && toSinkCall(syntaxNode)
		if (syntaxNode && sinkCall) {
			const { checkName, sinkName } = sinkCall
			const sinkLine = syntaxNode.loc?.start.line ?? 1
			const checkObservation = `${sinkName} with a value that is not constant`
			inspectionFindingCandidates.push({
				subject: CHECK_SUBJECTS[checkName],
				path: filePath,
				line: sinkLine,
				checkName,
				checkObservation,
			})
		}

		// the value's fields, walked next
		for (const fieldValue of Object.values(walkedValue)) {
			unwalkedValues.push(fieldValue)
		}
	}

	// the sinks in walk order
	return inspectionFindingCandidates
}

// the sink a node calls or writes with a value that is not constant, or null
function toSinkCall(syntaxNode: SyntaxNode): SinkCall | null {
	// a call, and a new Function
	if (syntaxNode.type === "CallExpression" || syntaxNode.type === "OptionalCallExpression") {
		return toCalledSink(syntaxNode)
	}
	if (syntaxNode.type === "NewExpression") {
		const isDynamicCode =
			toNodeName(syntaxNode.callee) === "Function" && toSyntaxNodes(syntaxNode.arguments).some(isNonConstant)
		return isDynamicCode ? { checkName: "dynamicCode", sinkName: "new Function" } : null
	}

	// an html property written
	if (syntaxNode.type === "AssignmentExpression") {
		const propertyName = toMemberNames(syntaxNode.left)?.propertyName ?? ""
		const isRawHtml = HTML_PROPERTY_NAMES.has(propertyName) && isNonConstant(toSyntaxNode(syntaxNode.right))
		return isRawHtml ? { checkName: "rawHtml", sinkName: propertyName } : null
	}

	// a raw html attribute in JSX
	const isRawHtmlAttribute =
		syntaxNode.type === "JSXAttribute" && toNodeName(syntaxNode.name) === "dangerouslySetInnerHTML"
	return isRawHtmlAttribute ? { checkName: "rawHtml", sinkName: "dangerouslySetInnerHTML" } : null
}

// the sink a call names, if its first argument is not constant
function toCalledSink(syntaxNode: SyntaxNode): SinkCall | null {
	// a call by name, bare or on an object, with a first argument that is not constant
	const [firstArgument] = toSyntaxNodes(syntaxNode.arguments)
	const memberNames = toMemberNames(syntaxNode.callee)
	const functionName = memberNames?.propertyName ?? toNodeName(syntaxNode.callee)
	if (!functionName || !isNonConstant(firstArgument)) {
		return null
	}

	// the check the name and its object call for
	const objectName = memberNames ? memberNames.objectName : null
	const checkName = toCallCheckName(objectName, functionName, firstArgument)
	return checkName ? { checkName, sinkName: objectName ? `${objectName}.${functionName}` : functionName } : null
}

// the check of a call to a function, bare if its object name is null, or null if the call is no sink
function toCallCheckName(
	objectName: string | null,
	functionName: string,
	firstArgument: SyntaxNode | undefined,
): SecurityCheckName | null {
	// shell and file system calls, bare or on their module's object
	const isBare = objectName === null
	if (SHELL_FUNCTION_NAMES.has(functionName) && (isBare || SHELL_OBJECT_NAMES.has(objectName))) {
		return "shellCommand"
	}
	if (FILE_SYSTEM_FUNCTION_NAMES.has(functionName) && (isBare || FILE_SYSTEM_OBJECT_NAMES.has(objectName))) {
		return "fileSystemPath"
	}

	// eval and fetch, called bare
	if (isBare) {
		return functionName === "eval" ? "dynamicCode" : functionName === "fetch" ? "requestUrl" : null
	}

	// a raw query helper with any value, and a query call with text built from values
	const isBuiltQuery = QUERY_FUNCTION_NAMES.has(functionName) && isBuiltText(firstArgument)
	return RAW_QUERY_FUNCTION_NAMES.has(functionName) || isBuiltQuery ? "rawQuery" : null
}

// a value whose text is not fixed in the source: anything but a literal, a template with no values, or a list of them
function isNonConstant(syntaxNode: SyntaxNode | null | undefined): boolean {
	// a missing value is constant
	if (!syntaxNode) {
		return false
	}

	// a literal, a template with no values, and a list of fixed values are fixed
	if (CONSTANT_LITERAL_TYPES.has(syntaxNode.type)) {
		return false
	}
	if (syntaxNode.type === "TemplateLiteral") {
		return toSyntaxNodes(syntaxNode.expressions).length > 0
	}
	return syntaxNode.type !== "ArrayExpression" || toSyntaxNodes(syntaxNode.elements).some(isNonConstant)
}

// text built from values: a template with values, or a concatenation
function isBuiltText(syntaxNode: SyntaxNode | undefined): boolean {
	if (syntaxNode?.type === "TemplateLiteral") {
		return toSyntaxNodes(syntaxNode.expressions).length > 0
	}
	return syntaxNode?.type === "BinaryExpression" && syntaxNode.operator === "+"
}

// a member's property name and the name of its object: the object's own name, its last property's, or empty
function toMemberNames(nodeValue: unknown): { objectName: string; propertyName: string } | null {
	// a member read by a fixed name
	const syntaxNode = toSyntaxNode(nodeValue)
	const isMember = syntaxNode?.type === "MemberExpression" || syntaxNode?.type === "OptionalMemberExpression"
	const propertyName = isMember && !syntaxNode.computed ? toNodeName(syntaxNode.property) : null
	if (!syntaxNode || !propertyName) {
		return null
	}

	// the object, named or itself a member
	const objectName = toNodeName(syntaxNode.object) ?? toMemberNames(syntaxNode.object)?.propertyName ?? ""
	return { objectName, propertyName }
}

// an identifier's name, or null
function toNodeName(nodeValue: unknown): string | null {
	const syntaxNode = toSyntaxNode(nodeValue)
	const isIdentifier = syntaxNode?.type === "Identifier" || syntaxNode?.type === "JSXIdentifier"
	return isIdentifier && typeof syntaxNode.name === "string" ? syntaxNode.name : null
}

// a value as a syntax node, or null if it is not one
function toSyntaxNode(nodeValue: unknown): SyntaxNode | null {
	const isNode =
		!!nodeValue && typeof nodeValue === "object" && typeof (nodeValue as { type?: unknown }).type === "string"
	return isNode ? (nodeValue as SyntaxNode) : null
}

// the syntax nodes of a list, holes and other values left out
function toSyntaxNodes(nodeListValue: unknown): SyntaxNode[] {
	return Array.isArray(nodeListValue) ? nodeListValue.flatMap((nodeListItem) => toSyntaxNode(nodeListItem) ?? []) : []
}

// which lines of a file the focus line of an Inspection Finding can be
import { isPhpPath } from "./inspectionFileRules"

// how much of a cited line the patterns below read. a line made to be slow can be as long as its file
const MAX_CITED_LINE_LENGTH = 2000

/**
 * Returns the trimmed text of a line by its number, cut to a length that the patterns read quickly.
 */
export function toCitedLine(fileLines: string[], lineNumber: number): string {
	return (fileLines[lineNumber - 1] ?? "").trim().slice(0, MAX_CITED_LINE_LENGTH)
}

/**
 * Says whether a trimmed line holds code that a finding can point at, and not a bare declaration, a delimiter or a
 * comment alone.
 */
export function isActionableLine(focusLineText: string, filePath: string): boolean {
	if (isPhpPath(filePath)) {
		return isActionablePhpLine(focusLineText)
	}
	const functionDeclarationPattern =
		/^(?:(?:export|default|async|public|private|static)\s+)*(?:function|def|func|fn)\s+\w+\s*\([^)]*\)\s*(?:[:{;]|$)\s*$/
	// match a Rust declaration with its visibility, generics and return type, up to the start of its body. a name follows
	// `fn`, so a JavaScript variable of that name is no declaration
	const rustDeclarationPattern =
		/^(?:(?:pub(?:\([^)]*\))?|const|async|unsafe|extern(?:\s+"[^"]*")?)\s+)*fn\s+(?:r#)?\w+\s*[<(][^{}]*(?:\{\s*)?$/
	// match a Kotlin declaration with its modifiers, receiver and return type, up to the start of its body. a line with
	// an equals sign can hold the body itself
	const kotlinDeclarationPattern = /^(?:[a-z]+\s+)*fun\s[^(){}=]+\([^{}=]*(?:\{\s*)?$/
	if (kotlinDeclarationPattern.test(focusLineText)) {
		return false
	}
	// reject bare declarations, empty delimiters and comments
	return (
		Boolean(focusLineText) &&
		!functionDeclarationPattern.test(focusLineText) &&
		!rustDeclarationPattern.test(focusLineText) &&
		!/^[{}()[\],;]+$/.test(focusLineText) &&
		!/^\s*(?:\/\/|#|\/\*|\*|(?:export\s+)?(?:const|let|class|function|import)\s+\w+\s*(?:[;{]|$))/.test(focusLineText)
	)
}

// reject a PHP line that holds nothing but a comment, delimiters or a declaration with no code of its body. a line that
// starts with an attribute is code, and so is a class that extends or implements another type, as a queued job does
function isActionablePhpLine(focusLineText: string): boolean {
	// read each text in quotes of a method's line as an empty one, because a default value can hold a brace
	const methodText = focusLineText.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, "''")

	// match a method and a type up to the start of its body, a namespace and an import. each can have a comment after it
	const methodDeclarationPattern =
		/^(?:(?:abstract|final|private|protected|public|static)\s+)*function\s+&?\w+\s*\([^{}]*(?:\{\s*(?:\}\s*)?(?:(?:\/\/|#(?!\[)).*)?)?$/i
	const typeDeclarationPattern =
		/^(?:(?:abstract|final|readonly)\s+)*(?:class|enum|interface|trait)\s+\w+(?:\s*:\s*\w+)?\s*(?:\{\s*(?:\}\s*)?)?(?:(?:\/\/|#(?!\[)).*)?$/i
	const nameDeclarationPattern = /^(?:namespace|use)\s[^;]*(?:;\s*(?:(?:\/\/|#|\/\*).*)?)?$/i

	// compare a method without its texts in quotes, and any other line as it is
	const isDeclaration =
		methodDeclarationPattern.test(methodText) ||
		typeDeclarationPattern.test(focusLineText) ||
		nameDeclarationPattern.test(focusLineText)

	// reject a declaration, empty delimiters and comments
	return (
		Boolean(focusLineText) &&
		!isDeclaration &&
		!/^(?:[{}()[\],;]+|<\?(?:php)?|\?>)$/i.test(focusLineText) &&
		!/^(?:\/\/|#(?!\[)|\/\*|\*)/.test(focusLineText)
	)
}

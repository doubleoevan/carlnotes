// which lines of a file the focus line of an Inspection Finding can be
import { COMPONENT_PATH_PATTERN } from "./componentFiles"
import { isCsharpPath, isPhpPath } from "./inspectionFileRules"
import { isRubyPath, isRubyTemplate } from "./rubyFilePaths"

// how much of a cited line the patterns below read. a line made to be slow can be as long as its file
const MAX_CITED_LINE_LENGTH = 2000

// a text in quotes, which can hold a brace or the start of a comment
const QUOTED_TEXT_PATTERN = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g

// the Ruby code between two marks of an ERB template
const ERB_TAG_PATTERN = /<%(?!%).*?(?:%>|$)/g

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
	if (
		COMPONENT_PATH_PATTERN.test(filePath) &&
		/^(?:<\/?(?:script|style|template)\b[^>]*>|<!--.*-->)$/.test(focusLineText)
	) {
		return false
	}
	// read a line of PHP and of C# by the rules of its language
	if (isPhpPath(filePath)) {
		return isActionablePhpLine(focusLineText)
	}
	if (isCsharpPath(filePath)) {
		return isActionableCsharpLine(focusLineText)
	}

	// read a line of Ruby, and the code between the marks of a template
	if (isRubyPath(filePath)) {
		return isActionableRubyLine(focusLineText)
	}
	if (isRubyTemplate(filePath)) {
		return isActionableTemplateLine(focusLineText)
	}

	// Reject an empty Swift declaration while retaining an expression on the same line.
	if (
		filePath.endsWith(".swift") &&
		/^(?:(?:@[\w.]+|private|fileprivate|internal|package|public|open|static|final|mutating|nonmutating|class|override|required|convenience|indirect|distributed|nonisolated)\s+)*(?:(?:func|struct|class|actor|enum|protocol|extension|typealias)\s+[\w`]+|init[?!]?\s*\()[^{}]*(?:\{\s*)?$/.test(
			focusLineText,
		)
	) {
		return false
	}
	// match a declaration with its modifiers up to the start of its body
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
	const methodText = focusLineText.replace(QUOTED_TEXT_PATTERN, "''")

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

// reject a C# line that holds nothing but a comment, a directive, delimiters or a declaration with no code of its body. a
// line that starts with an attribute is code, and so is a type that names its base, because the base can make it a worker
function isActionableCsharpLine(focusLineText: string): boolean {
	// leave out the texts in quotes and a comment after the code, and keep the type arguments of a call in one word with
	// its name
	const lineWithoutTexts = focusLineText.replace(QUOTED_TEXT_PATTERN, "''")
	const codeText = lineWithoutTexts.replace(/\s*(?:\/\/|\/\*).*$/, "").replace(/,\s+/g, ",")
	// match the marks of an expression: an arrow, what follows a parameter list, the first word and a sign between two words
	const expressionPattern =
		/=>|\)\s*:|^(?:and|as|ascending|await|by|case|descending|else|equals|from|goto|group|in|into|is|join|let|new|not|on|or|orderby|out|ref|return|select|throw|when|where|with|yield)\s|^[^(]*\s[^\w\s@(){}]+\s/
	// any other line that starts with two words declares the second one, with parameters or accessors at most
	const declarationPattern =
		/^[@\w][^\s(){}=;"']*\s[^(){}=;"']*[\w>\]?]\s*(?:;|\([^{}]*(?:\{\s*(?:\}\s*)?)?|\{\s*(?:(?:(?:internal|private|protected|public|readonly)\s+)*(?:add|get|init|remove|set)\s*;\s*)*(?:\}\s*)?)?$/

	// reject a declaration, empty delimiters, a directive and a line inside a comment
	return (
		Boolean(codeText) &&
		(expressionPattern.test(codeText) || !declarationPattern.test(codeText)) &&
		!/^[{}()[\],;]+$/.test(codeText) &&
		!/^(?:#|\*)/.test(codeText)
	)
}

// reject a Ruby line that holds nothing but a comment, delimiters, a word that opens or closes a block, or a declaration
// with no code of its body. a class that names its parent is code, because the parent can make it a job
function isActionableRubyLine(focusLineText: string): boolean {
	// read each text in quotes as an empty one, and leave out a comment after the code and an `end` on the same line
	const lineWithoutTexts = focusLineText.trim().replace(QUOTED_TEXT_PATTERN, "''")
	const codeText = lineWithoutTexts
		.replace(/(?:^|\s)#(?!\{).*$/, "")
		.replace(/\s*;\s*end$/, "")
		.trim()

	// match a method up to its body, where a parameter can have a default value, and a module or a class with no parent
	const methodDeclarationPattern =
		/^(?:\w+\s+)?def\s+(?:\w+\.)?(?:\w+(?!\w)[?!=]?|[^\w\s(]+)\s*(?:\((?:[^()]|\([^()]*\))*\)?|[^=;(]*)$/
	const typeDeclarationPattern = /^(?:(?:class|module)\s+[\w:]+|class\s*<<\s*\w+)$/

	// match an attribute, the import of a file and a line of words that hold no code
	const nameDeclarationPattern = /^(?:attr_(?:accessor|reader|writer)\b.*|require(?:_relative)?[ (]*''\)?)$/
	const blockWordPattern =
		/^(?:(?:begin|do|else|end|ensure|module_function|private|protected|public|rescue|then)\b|[{}()[\],;|\s])*$/
	return (
		!/^(?:=(?:begin|end)|__END__)\b/.test(codeText) &&
		![methodDeclarationPattern, typeDeclarationPattern, nameDeclarationPattern, blockWordPattern].some(
			(declarationPattern) => declarationPattern.test(codeText),
		)
	)
}

// reject a line of a template if its Ruby code is only a comment or a word that closes a block and no element opens
// beside it. reject a line that only ends a tag too. a line of markup with no Ruby code counts, as on a page of another
// language
function isActionableTemplateLine(focusLineText: string): boolean {
	const erbTags = focusLineText.match(ERB_TAG_PATTERN)
	if (erbTags) {
		return (
			/<[a-z]/i.test(focusLineText.replaceAll(ERB_TAG_PATTERN, "")) ||
			erbTags.some((erbTag) => isActionableRubyLine(erbTag.replace(/^<%[-=]*|-?%>$/g, "")))
		)
	}

	// read the code after the sign that starts a line of Haml or Slim. a slash starts a comment there
	const [, codeText] = focusLineText.match(/^[-=~&!]+(?!%>)(.*)$/) ?? []
	return codeText === undefined ? !/^(?:\/|-?%>|$)/.test(focusLineText) : isActionableRubyLine(codeText)
}

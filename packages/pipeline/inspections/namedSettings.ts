// the settings of a text, each with its name and its value: literals under a name, credentials in calls and in pairs,
// setting lines, and the settings that only a properties, YAML or XML file writes. secretValues.ts decides which of
// them are secrets
import { posix } from "node:path"
import { isPhpPath } from "./inspectionFileRules"

export type NamedSetting = {
	settingName: string
	settingValue: string
	// whether the value is in single quotes that no double quotes surround. PHP fills no variable into such a text
	isSingleQuoted?: boolean
}

// a string literal of six characters or more. String::from(…), Some(…) and a type for secrets, as in
// SecretString::new(…), leave its text as it is, and so does a sign before its quote, as in Rust's *b"…" and C#'s @"…".
// a single quote takes no sign, because &'a starts a lifetime. a raw string ends at a quote with as many hashes as its
// first quote, and a literal inside another one ends at a quote with the same backslashes before it, as in a string of
// JSON. the length of these two has a limit, so a line of literals that never end is read in linear time. the others
// repeat a group for each backslash and not for each character, because a pattern that repeats one 100,000 times runs out
// of memory and finds nothing in the rest of the file
const STRING_LITERAL_PATTERN =
	/(?:(?:\w*String::from|Secret\w*::(?:from|new)|Secret(?:Bytes|Str)|Some)\(\s*){0,2}(?:[&*@]{0,2}b?(?:r(?<hashes>#*)"(?<rawText>(?:(?!"\k<hashes>)[^\r\n]){6,200})"|"(?<doubleQuotedText>(?=(?:[^"\\\r\n]|\\.){6})[^"\\\r\n]*(?:\\.[^"\\\r\n]*)*)")|b?'(?<singleQuotedText>(?=(?:[^'\\\r\n]|\\.){6})[^'\\\r\n]*(?:\\.[^'\\\r\n]*)*)'|`(?<templateText>(?=(?:[^`\\\r\n]|\\.){6})[^`\\\r\n]*(?:\\.[^`\\\r\n]*)*)`|(?<escapedQuote>\\+["'])(?<escapedText>(?:(?!(?<!\\)\k<escapedQuote>)[^\r\n]){6,200})\k<escapedQuote>)/

// a Windows path, which starts at a drive or has three parts or more, or a regular expression with a class such as \d,
// as a raw string holds it
const PATH_OR_REGEX_PATTERN = /^[a-z]:\\|^[\w .:{}-]+(?:\\[\w .:{}-]+){2,}$|\\[wdsb](?![a-z])/i

// the text between a name and its literal: a sign, or the start of a fallback after ??, || or Rust's unwrap_or. the
// name can stand in quotes and in brackets, as in config["API_KEY"] = "…", or be the argument of the call that the
// fallback follows, as in getenv("API_KEY") ?: "…"
const ASSIGNMENT_PATTERN =
	/(?:\\*["']\]?)?\s*(?::?=|:|(?:\?\?|\|\|)=?|\)\s*\.unwrap_or(?:_else)?\((?:\|\w*\|)?|(?<=["'])\)\s*(?:\?\?|\|\||\?:|or\b|\{))/

// the same text with the type of a string or of bytes in it, or with Python's Final. Rust needs a type on every
// constant, as in API_KEY: &'static str = "…", and Go writes apiKey string = "…"
const TYPED_ASSIGNMENT_PATTERN =
	/\s*:[\w&'<>[\]| ]{0,60}(?:[Ss]tr(?:ing)?\b|\b(?:bytes|Final)\b|u8(?:; ?\w+)?\])(?:[>\]]| ?\| ?\w+)*\s*=|\s+string\s*=/

// a name, then a literal assigned to it or given as its fallback. the name is one run of name characters, so a long run
// of them is read once
const ASSIGNED_LITERAL_PATTERN = new RegExp(
	`\\b(?<settingName>[A-Za-z0-9_]+)(?:${ASSIGNMENT_PATTERN.source}|${TYPED_ASSIGNMENT_PATTERN.source})\\s*${STRING_LITERAL_PATTERN.source}`,
	"g",
)

// the last word of a name that says its value is a credential. key alone is no such word, because most keys are public
const CREDENTIAL_WORD_PATTERN =
	/(?:passw(?:or)?d|passphrase|pwd|secret|token|(?:access|account|api|private|secret|signing)[-_]?key)/

// a call that logs a user in with the password after the user, as in SetBasicAuth("app", "…") and
// DriverManager.getConnection(url, "app", "…")
const LOGIN_CALL_PATTERN =
	/(?:user(?:name)?_?password(?:credentials?)?|password_?authentication|network_?credential|basic_?auth(?:entication)?|http_?basic|credentials\.basic|drivermanager\.getconnection|mysqli(?:_connect)?|new\s+pdo)/

// the text between a credential's name and its literal: the start of a call with at most two arguments before the
// literal, the comma after a quoted name, an arrow or a space, as in setPassword("…"), getenv("DB_PASSWORD", "…"),
// "password" => "…" and PASSWORD '…'
const CREDENTIAL_CONNECTOR_PATTERN =
	/\(\s*(?<earlierArguments>(?:(?:"[^"\r\n]{0,200}"|'[^'\r\n]{0,200}'|[^,()"'\r\n]{1,100}),\s*){1,2})?|["']\s*,\s*(?:default\s*=\s*)?|["']?\s*(?:=>|->|to\b)\s*|[ \t]+/

// the value of a pair inside a longer text, such as a connection string: password=… up to a space, a separator or the
// quote that ends the text. a value that starts with a colon, an at sign or a percent sign names a parameter. the
// length has a limit, so a line of pairs that never end is read in linear time
const PAIR_VALUE_PATTERN = /[^\s;&"'`,<>(){}$\\|:@%=][^\s;&"'`,<>(){}$\\|]{5,200}(?=[\s;&"'`\\]|$)/

// a credential in a call, after its quoted name, after an arrow or in a pair. the pattern starts at the last word of the
// name, because a search from the start of every word takes twice as long. it only looks ahead at the value, because the
// value can hold a credential of its own, as in getConnection("jdbc:…?password=…")
const CREDENTIAL_SETTING_PATTERN = new RegExp(
	`(?:(?<loginCall>${LOGIN_CALL_PATTERN.source})|(?<credentialWord>${CREDENTIAL_WORD_PATTERN.source}))(?==(?<pairValue>${PAIR_VALUE_PATTERN.source})|(?<connector>${CREDENTIAL_CONNECTOR_PATTERN.source})${STRING_LITERAL_PATTERN.source}(?<callEnd>(?:\\.\\w+\\(\\))*\\s*\\))?)`,
	"gi",
)

// the text before a credential's last word that can hold the rest of its name and the start of a call
const NAME_START_LENGTH = 120
const FIRST_ARGUMENT_START_PATTERN = /\(\s*["'][\w.:-]*$/

// a call that sets the credential it is named after. another call, such as resetPassword("user-1234"), takes another
// text
const CREDENTIAL_CALL_NAME_PATTERN = new RegExp(
	`^(?:(?:set|with)\\w*|(?:auth|client|(?:key|trust)?_?store|secret)_?)?${CREDENTIAL_WORD_PATTERN.source}$`,
	"i",
)

// a second name for a credential, such as password2
const SECOND_NAME_PATTERN = new RegExp(`${CREDENTIAL_WORD_PATTERN.source}_?\\d$`, "i")

// the default of a placeholder, as in Spring's ${db.password:…} and a shell's ${DB_PASSWORD:-…}
const PLACEHOLDER_DEFAULT_PATTERN = /\$\{(?:[\w.-]*[.-])?(\w+):[-=]?([^\s"'${}?+][^\s"'${}]{5,})\}/g

// a key or a salt that a PHP file writes after a quoted name, as in 'key' => env('APP_KEY', '…') and
// $settings['hash_salt'] = '…'
const PHP_KEY_PATTERN =
	/["'](?:\w*_)?(?:key|salt)["']\s*(?:,|\]\s*=|=>(?:\s*env\(\s*["']\w+["']\s*,)?)\s*(["'])([^"'\r\n]{16,200})["']/gi

// a property or a constant of a PHP class, as in $user->password, $this->config?->token and self::TOKEN
const PHP_MEMBER_PATTERN = /^(?:\$\w+|\\?\w+(?:\\\w+)*(?=::))(?:(?:\??->|::)\$?\w+)+$/

// the settings that only one file type writes, by the file's extension. a properties or YAML file can join the words of
// a name with dots and dashes, as in client-secret, and an XML file has elements and named properties. the last word of
// a name says what the value is
const JOINED_NAME_SETTING_PATTERN =
	/^[ \t]*(?:[\w.-]*[.-])?(\w+)[ \t]*[:=][ \t]*([^\s"'#,;()]{6,})(?:[ \t]+#.*)?[ \t]*$/gm
const FILE_SETTING_PATTERNS = new Map([
	[".properties", JOINED_NAME_SETTING_PATTERN],
	[".yaml", JOINED_NAME_SETTING_PATTERN],
	[".yml", JOINED_NAME_SETTING_PATTERN],
	[".xml", /(?:<|\b(?:name|key)=["'])(?:[\w.-]*[.-])?(\w+)(?:["']\s+value=["']|["']?\s*>\s*)([^\s"'<>()]{6,})/g],
])

// an unquoted value alone on its line under an environment-style name, as a .env file or a YAML setting writes it. a
// double colon sets nothing, as in the Rust path Token::RecursivePrefix
const SETTING_LINE_PATTERN =
	/^[ \t]*(?:export[ \t]+)?([A-Z][A-Z0-9_]*)[ \t]*(?:=|:(?!:))[ \t]*["']?([^\s"'#,;()]{6,})["']?(?:[ \t]+#.*)?[ \t]*$/gim
// skip standalone comments and close each here document at its own delimiter
const embeddedTextPattern =
	/(?<![^\n])[ \t]*(?:\/\/|#(?=\s))[^\r\n]*|`(?:\\[\s\S]|[^`\\])*(?:`|$)|"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|'(?:\\[\s\S]|[^'\\])*(?:'|$)|<<[-~]?[ \t]*["']?(\w+)["']?[ \t]*\r?\n[\s\S]*?(?:(?<=\n)[ \t]*\1[ \t]*;?(?=\r?\n|$)|$)/g
const sourceReferencePattern = /^(?:[A-Za-z_$][\w$]*(?:\.[\w$]+)*!?(?:<[\w$.<>[\]|]+>)?|[\w$]+(?:\[\])+)$/

// the endings of source files. PHP has a few more, which isPhpPath knows
const SOURCE_PATH_PATTERN =
	/\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kts?|gradle|groovy|scala|swift|dart|exs?|php|cs|c|cc|cpp|h|hpp|astro|vue|svelte)$/i

/**
 * Returns the settings of a text in the forms that any file can write, and in the form of the file's own type.
 */
export function findNamedSettings(searchedText: string, filePath = ""): NamedSetting[] {
	// the forms in which another text can take a credential's place, such as a field's name or a translation
	const possibleCredentials = [
		...findCredentialSettings(searchedText, filePath),
		...toNamedSettings(searchedText.matchAll(PLACEHOLDER_DEFAULT_PATTERN)),
		...findFileSettings(searchedText, filePath),
		...(isPhpPath(filePath) ? findPhpKeys(searchedText) : []),
	]
	return [
		...findAssignedLiterals(searchedText),
		...possibleCredentials.filter(({ settingValue }) => isCredentialShaped(settingValue)),
		...findSettingLines(searchedText, filePath),
	]
}

// whether a value is no word, message, choice of rules such as required|min:8 or second name. the digits of an escaped
// letter such as \u00f1 don't count
function isCredentialShaped(settingValue: string): boolean {
	return /\d/.test(settingValue) && !/[\s|]|\\u/.test(settingValue) && !SECOND_NAME_PATTERN.test(settingValue)
}

// the literals that a text assigns to a name, and the ones inside each of them, as in config = "password='…'"
function findAssignedLiterals(searchedText: string): NamedSetting[] {
	return Array.from(searchedText.matchAll(ASSIGNED_LITERAL_PATTERN)).flatMap(({ groups, index: nameOffset }) => {
		const literalText = toLiteralText(groups)
		const isSingleQuoted = isSingleQuotedLiteral(groups?.singleQuotedText, { searchedText, nameOffset })
		// keep the quotes around the whole text, which decide how PHP reads a literal inside it
		const nestedLiterals = findAssignedLiterals(literalText).map((nestedLiteral) => ({
			...nestedLiteral,
			isSingleQuoted,
		}))

		// a path or a regular expression is no credential, but one can stand inside it
		if (groups?.rawText && PATH_OR_REGEX_PATTERN.test(literalText)) {
			return nestedLiterals
		}
		return [{ settingName: groups?.settingName ?? "", settingValue: literalText, isSingleQuoted }, ...nestedLiterals]
	})
}

// the text between a literal's quotes, whichever form the literal has
function toLiteralText(literalGroups: Record<string, string | undefined> = {}): string {
	const { rawText, doubleQuotedText, singleQuotedText, templateText, escapedText } = literalGroups
	return rawText ?? doubleQuotedText ?? singleQuotedText ?? templateText ?? escapedText ?? ""
}

// whether a literal is in single quotes that no double quotes surround
function isSingleQuotedLiteral(
	singleQuotedText: string | undefined,
	{ searchedText, nameOffset }: { searchedText: string; nameOffset: number },
): boolean {
	// look for double quotes around the literal only if the literal can hold a variable
	if (!singleQuotedText?.includes("$")) {
		return singleQuotedText !== undefined
	}
	return findOpenQuote(searchedText, searchedText.indexOf(singleQuotedText, nameOffset) - 1) !== '"'
}

/**
 * Returns the quote that opens the text around an offset, or undefined outside a text. It reads only the offset's line.
 */
export function findOpenQuote(searchedText: string, textOffset: number): string | undefined {
	// limit the characters before the offset, so a long line of literals is read in linear time
	const textBefore = searchedText.slice(Math.max(0, textOffset - 500), textOffset)
	const lineTextBefore = textBefore.slice(textBefore.lastIndexOf("\n") + 1)

	// open a text at its first quote and close it at the next one of the same kind
	let openQuote: string | undefined
	for (const [quoteOrEscape] of lineTextBefore.matchAll(/\\.|["']/g)) {
		// open nothing at an escape, which is two characters long
		if (openQuote === undefined && quoteOrEscape.length === 1) {
			openQuote = quoteOrEscape
		} else if (openQuote === quoteOrEscape) {
			openQuote = undefined
		}
	}
	return openQuote
}

// the credentials in calls, after quoted names and arrows, and in pairs
function findCredentialSettings(searchedText: string, filePath: string): NamedSetting[] {
	const isSourceFile = isSourcePath(filePath)
	const isInsideLiteral = createLiteralRangeReader(searchedText)
	return Array.from(searchedText.matchAll(CREDENTIAL_SETTING_PATTERN)).flatMap(({ groups = {}, index }) => {
		// add the start of the name to its last word
		const { loginCall, credentialWord, pairValue, earlierArguments } = groups
		const textBefore = searchedText.slice(Math.max(0, index - NAME_START_LENGTH), index)
		const settingName = `${/\w*$/.exec(textBefore)?.[0]}${loginCall ?? credentialWord}`

		// a pair of source code outside a literal can assign a variable
		if (pairValue) {
			return isSourceFile && !isInsideLiteral(index) ? [] : [{ settingName, settingValue: pairValue }]
		}

		// a login call has a user before its password
		const literalSetting = {
			settingValue: toLiteralText(groups),
			isSingleQuoted: isSingleQuotedLiteral(groups.singleQuotedText, { searchedText, nameOffset: index }),
		}
		if (loginCall && earlierArguments) {
			return [{ settingName: "password", ...literalSetting }]
		}
		return isCredentialLiteral({ settingName, textBefore, ...groups }) ? [{ settingName, ...literalSetting }] : []
	})
}

// a credential's name, the text before its last word, and the text between the name and the literal and after it
type CredentialLiteralOptions = { settingName: string; textBefore: string; connector?: string; callEnd?: string }

// whether the text around a literal says that the literal is the credential which the name before it names
function isCredentialLiteral({ settingName, textBefore, connector = "", callEnd }: CredentialLiteralOptions): boolean {
	// a call has the credential it is named after as its last argument
	if (connector.startsWith("(")) {
		return !!callEnd && CREDENTIAL_CALL_NAME_PATTERN.test(settingName)
	}

	// a quoted name and its value are the only two arguments. a longer list can hold names alone
	return !connector.includes(",") || (!!callEnd && FIRST_ARGUMENT_START_PATTERN.test(textBefore))
}

// the settings in the form of the file's own type
function findFileSettings(searchedText: string, filePath: string): NamedSetting[] {
	const settingPattern = FILE_SETTING_PATTERNS.get(posix.extname(filePath))
	return settingPattern ? toNamedSettings(searchedText.matchAll(settingPattern)) : []
}

// the complete setting lines of a text
function findSettingLines(searchedText: string, filePath: string): NamedSetting[] {
	const isInsideLiteral = createLiteralRangeReader(searchedText)
	const lineMatches = Array.from(searchedText.matchAll(SETTING_LINE_PATTERN)).filter((lineMatch) => {
		const [settingLine, , settingValue = ""] = lineMatch
		const isQuoted = /["']/.test(settingLine)
		if (isPhpPath(filePath) && !isQuoted && PHP_MEMBER_PATTERN.test(settingValue)) {
			return false
		}
		// keep bare source references outside embedded configuration readable
		const isBareReference = sourceReferencePattern.test(settingValue) && !isQuoted
		if (isSourcePath(filePath) && isBareReference && !isInsideLiteral(lineMatch.index)) {
			return false
		}
		// Keep type examples in documentation without exempting arbitrary credentials in prose.
		const isTypeName = /^(?:string|number|boolean|unknown)$/.test(settingValue) && !isQuoted
		return !(isTypeName && /\.mdx?$/i.test(filePath))
	})
	// Keep quoted credentials and settings data in the redaction pass.
	return toNamedSettings(lineMatches)
}

// whether a file's unquoted values can be names of variables
function isSourcePath(filePath: string): boolean {
	return SOURCE_PATH_PATTERN.test(filePath) || isPhpPath(filePath)
}

// each match's first group as the name and its second group as the value
function toNamedSettings(settingMatches: Iterable<RegExpMatchArray>): NamedSetting[] {
	return Array.from(settingMatches, ([, settingName = "", settingValue = ""]) => ({ settingName, settingValue }))
}

// the keys and salts of a PHP text. a salt is as secret as a key
function findPhpKeys(phpText: string): NamedSetting[] {
	return Array.from(phpText.matchAll(PHP_KEY_PATTERN), ([, quoteMark, settingValue = ""]) => ({
		settingName: "key",
		settingValue,
		isSingleQuoted: quoteMark === "'",
	}))
}

// a reader that says whether an offset is inside a literal or a comment. the offsets must rise from call to call, so
// the reader advances through the literal ranges once
function createLiteralRangeReader(searchedText: string): (textOffset: number) => boolean {
	const embeddedText = searchedText.matchAll(embeddedTextPattern)
	let currentLiteral: RegExpExecArray | undefined
	return (textOffset) => {
		// skip each literal that ends before the offset. after the last one nothing is inside a literal
		while (!currentLiteral || currentLiteral.index + currentLiteral[0].length <= textOffset) {
			currentLiteral = embeddedText.next().value
			if (!currentLiteral) {
				return false
			}
		}
		// distinguish a later literal from the one containing the setting
		return currentLiteral.index <= textOffset
	}
}

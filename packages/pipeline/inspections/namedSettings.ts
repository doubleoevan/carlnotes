// the settings of a text, each with its name and its value: literals under a name, credentials in calls and in pairs, and
// setting lines. commandSettings.ts, fileTypeSettings.ts and rubySettings.ts read the forms of a command, of one file
// type and of Ruby, and namedSecrets.ts decides which settings are secrets
import { findCommandSettings } from "./commandSettings"
import { findFileSettings, toNamedSettings } from "./fileTypeSettings"
import { isCsharpPath, isPhpPath } from "./inspectionFileRules"
import { createLiteralRangeReader } from "./literalRanges"
import { isRubyPath, isRubyTemplate } from "./rubyFilePaths"
import { findRubySettings } from "./rubySettings"
import { isSwiftSettingFile, swiftSettings } from "./swiftSettings"
import { isTranslationPath } from "./translationPaths"

export type NamedSetting = {
	settingName: string
	settingValue: string
	// whether the value is in single quotes that no double quotes surround. PHP fills no variable into such a text
	isSingleQuoted?: boolean
	// whether only a credential can stand at the value's place, as after the user in new NetworkCredential("app", "…")
	isCredentialPlace?: boolean
}

// the words of a name whose value is a secret. a CancellationToken of .NET stops work and is no secret
export const SECRET_NAME_PATTERN = /key|(?<!cancellation)token|secret|passw(?:or)?d|passphrase|pwd|credential|pepper/i

// a string literal of six characters or more. String::from(…), Some(…), C#'s Encoding.UTF8.GetBytes(…) and a type for
// secrets, as in SecretString::new(…), leave its text as it is, and so does a sign before its quote, as in Rust's *b"…"
// and C#'s @"…". a literal between three quotes can stand on a line of its own.
// a single quote takes no sign, because &'a starts a lifetime. a raw string ends at a quote with as many hashes as its
// first quote, and a literal inside another one ends at a quote with the same backslashes before it, as in a string of
// JSON. the length of these two has a limit, so a line of literals that never end is read in linear time. the others
// repeat a group for each backslash and not for each character, because a pattern that repeats one 100,000 times runs out
// of memory and finds nothing in the rest of the file
const STRING_LITERAL_PATTERN =
	/(?:(?:\w*String::from|Secret\w*::(?:from|new)|Secret(?:Bytes|Str)|Some|(?:System\.Text\.)?Encoding\.\w+\.GetBytes|Convert\.FromBase64String)\(\s*){0,2}(?:(?<literalSigns>[&*@$]{0,4})b?(?:"{3,8}\s*(?=\S)(?<tripleQuotedText>(?:(?!""")[^\r\n]){5,200}(?!")\S)\s*"{3}|r(?<hashes>#*)"(?<rawText>(?:(?!"\k<hashes>)[^\r\n]){6,200})"|"(?<doubleQuotedText>(?=(?:[^"\\\r\n]|\\.){6})[^"\\\r\n]*(?:\\.[^"\\\r\n]*)*)")|b?'(?<singleQuotedText>(?=(?:[^'\\\r\n]|\\.){6})[^'\\\r\n]*(?:\\.[^'\\\r\n]*)*)'|`(?<templateText>(?=(?:[^`\\\r\n]|\\.){6})[^`\\\r\n]*(?:\\.[^`\\\r\n]*)*)`|(?<escapedQuote>\\+["'])(?<escapedText>(?:(?!(?<!\\)\k<escapedQuote>)[^\r\n]){6,200})\k<escapedQuote>)/

// a Windows path, which starts at a drive or has three parts or more, or a regular expression with a class such as \d,
// as a raw string holds it
const PATH_OR_REGEX_PATTERN = /^[a-z]:\\|^[\w .:{}-]+(?:\\[\w .:{}-]+){2,}$|\\[wdsb](?![a-z])/i

// the text between a name and its literal: a sign, or the start of a fallback after ??, || or Rust's unwrap_or. the
// name can stand in quotes and in brackets, as in config["API_KEY"] = "…", or be the argument of the call that the
// fallback follows, as in getenv("API_KEY") ?: "…". a property of C# can have its accessors before the sign, as in
// ApiKey { get; set; } = "…"
const ASSIGNMENT_PATTERN =
	/(?:\\*["']\]?)?(?:\.presence)?\s*(?:(?:\{(?:get|set|init|private|protected|internal|[\s;]){1,40}\}\s*)?:?=|:|(?:\?\?|\|\|)=?|\)\s*\.unwrap_or(?:_else)?\((?:\|\w*\|)?|(?<=["'])\)(?:\.presence)?\s*(?:\?\?|\|\||\?:|or\b|\{))/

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

// the last word of a name that says its value is a credential, or Rails' secret_key_base. key alone is no such word,
// because most keys are public
const CREDENTIAL_WORD_PATTERN =
	/(?:passw(?:or)?d|passphrase|pwd|secret|token|(?:access|account|api|auth|encryption|jwt|master|private|secret|signing|subscription)[-_]?key(?:_base)?)/

// an argument of a call with the comma after it. it starts at a sign, so the spaces around it belong to one part of a
// pattern and a long run of them is read once
const ARGUMENT_PATTERN = /(?:"[^"\r\n]{0,200}"|'[^'\r\n]{0,200}'|[^\s,()"'][^,()"'\r\n]{0,99}),\s*/

// a call that logs a user in or opens a certificate. the password comes after the user or the file, as in
// SetBasicAuth("app", "…") and new X509Certificate2("app.pfx", "…"). some calls have an address before the user, as in
// getConnection(url, "app", "…")
const LOGIN_CALL_PATTERN =
	/(?:user(?:name)?_?password(?:credentials?)?|password_?authentication|network_?credential|basic_?auth(?:entication)?|http_?basic|credentials\.basic|user_?manager\.create(?:async)?|(?:add|hash)_?password(?:async)?|password_?sign_?in(?:async)?|(?:client|smtp|imap)\.authenticate(?:async)?|certificate2|pkcs12(?:from_?file)?|use_?https|basic_?aws_?credentials|twilio_?client\.init|client_?secret_?credential|drivermanager\.getconnection|mysqli(?:_connect)?|new\s+pdo)/
const ADDRESS_CALL_PATTERN = /^(?:client_?secret|drivermanager|mysqli|new)/i

// the password of such a call as its second argument, and as its third one
const SECOND_ARGUMENT_PATTERN = new RegExp(`\\(\\s*${ARGUMENT_PATTERN.source}${STRING_LITERAL_PATTERN.source}`, "y")
const THIRD_ARGUMENT_PATTERN = new RegExp(
	`\\(\\s*(?:${ARGUMENT_PATTERN.source}){2}${STRING_LITERAL_PATTERN.source}`,
	"y",
)

// the text between a credential's name and its literal: the start of a call with at most two arguments before the
// literal, the comma after a quoted name, an arrow or a space, as in setPassword("…"), getenv("DB_PASSWORD", "…"),
// "password" => "…" and PASSWORD '…'
const CREDENTIAL_CONNECTOR_PATTERN = new RegExp(
	`\\(\\s*(?<earlierArguments>(?:${ARGUMENT_PATTERN.source}){1,2})?|["']\\s*,\\s*(?:default\\s*=\\s*)?|["']?\\s*(?:=>|->|to\\b)\\s*|[ \\t]+`,
)

// the value of a pair inside a longer text, such as a connection string: password=… up to a space, a separator or the
// quote that ends the text. a comma ends it before the next pair, as in Redis's password=…,ssl=True. a value that
// starts with a colon, an at sign or a percent sign names a parameter, and one dollar sign starts a variable. the length
// has a limit, so a line of pairs that never end is read in linear time
const PAIR_VALUE_PATTERN = /[^\s;&"'`,<>(){}$\\|:@%=](?:[^\s;&"'`,<>(){}$\\|]|\$\$){5,200}(?=[\s;&"'`\\]|,\w+=|$)/

// the text of a connection string before its password, as in Server=db;User Id=app;
const CONNECTION_FIELD_PATTERN =
	/\b(?:server|host|data source|user(?: ?id|name)?|uid)[ \t]?=[^;&\s"']*[;& \t][^"'\r\n]*$/i

// a credential in a call, after its quoted name, after an arrow or in a pair. the pattern starts at the last word of the
// name, because a search from the start of every word takes twice as long. it only looks ahead at the value, because the
// value can hold a credential of its own, as in getConnection("jdbc:…?password=…")
const CREDENTIAL_SETTING_PATTERN = new RegExp(
	`(?:(?<loginCall>${LOGIN_CALL_PATTERN.source})|(?<credentialWord>${CREDENTIAL_WORD_PATTERN.source}))(?=(?<pairSign>[ \\t]?=[ \\t]?)(?<pairValue>${PAIR_VALUE_PATTERN.source})|(?<connector>${CREDENTIAL_CONNECTOR_PATTERN.source})${STRING_LITERAL_PATTERN.source}(?:(?<callEnd>(?:\\.\\w+\\(\\))*\\s*\\))|(?<itemEnd>\\s*\\}))?)`,
	"gi",
)

// a key that C# passes to the type that holds it, as in new ApiKeyCredential("…"),
// new SymmetricSecurityKey(Encoding.UTF8.GetBytes("…")) and new AuthenticationHeaderValue("Bearer", "…")
const KEY_ARGUMENT_PATTERN = new RegExp(
	`(?:\\bnew\\s+(?:[\\w.]+\\.)?(?:ApiKeyCredential|Azure(?:Named)?KeyCredential|AzureSasCredential|StorageSharedKeyCredential|SymmetricSecurityKey|HMACSHA\\d+)\\(\\s*(?:[^\\s,()][^,()\\r\\n]{0,99},\\s*)?|"(?:Bearer|Basic)"\\s*,\\s*(?=[$@]*"[^\\s"]*"))${STRING_LITERAL_PATTERN.source}`,
	"g",
)

// a password under the short name pass after its user, as in auth: { user: "app", pass: "…" }
const SHORT_NAME_PATTERN =
	/\bpass["']?\s*(?::|=>)\s*(["'`])([^\s"'`]{6,200})\1(?<=\buser(?:_?[nN]ame)?["']?\s*(?::|=>)[^{}]{1,420})/g

// the text before a credential's last word that can hold the rest of its name and the start of a call
const NAME_START_LENGTH = 120
const FIRST_ARGUMENT_START_PATTERN = /\(\s*["'][\w.:-]*$/
const DICTIONARY_ENTRY_START_PATTERN = /[{,]\s*\{\s*"[\w.:-]*$/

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

// a property or a constant of a PHP class, as in $user->password, $this->config?->token and self::TOKEN
const PHP_MEMBER_PATTERN = /^(?:\$\w+|\\?\w+(?:\\\w+)*(?=::))(?:(?:\??->|::)\$?\w+)+$/

// the name of an XML setting, as in <add key="PageSize" value="20"> and <Style x:Key="PageTitle">, and the expression
// that tells the rows of a page apart, as in Vue's :key="'row-' + row.id" and Blazor's @key="row.Id". none is a key
const SETTING_NAME_PATTERN =
	/(?:\b(?:x:|resource)|(?<=\s|v-bind|x-bind)[:@])key=(?:"[^"]*"|'[^']*')|\bkey=(?:"[^"]*"|'[^']*')(?=\s+value=)/gi

// an unquoted value alone on its line under an environment-style name, as a .env file or a YAML setting writes it. a
// double colon sets nothing, as in the Rust path Token::RecursivePrefix
const SETTING_LINE_PATTERN =
	/^[ \t]*(?:export[ \t]+)?([A-Z][A-Z0-9_]*)[ \t]*(?:=|:(?!:))[ \t]*["']?([^\s"'#,;()]{6,})["']?(?:[ \t]+#.*)?[ \t]*$/gim
// a setting line whose value starts with a quote. a quote in the comment after the value doesn't count
const QUOTED_SETTING_PATTERN = /^[^=:]*[=:][ \t]*["']/
// a setting line of code that gives a password as a number
const NUMBER_PASSWORD_PATTERN = /passw(?:or)?d[ \t]*=[ \t]*\d{6,}/i
// a value that names something in source code, as in settings.token, include_str! and string[]
const sourceReferencePattern = /^(?:[A-Za-z_$][\w$]*(?:\.[\w$]+)*!?(?:<(?:[\w$.<>[\]|]+>|\{))?|[\w$]+(?:\[\])+)$/

// the endings of source files. PHP has a few more, which isPhpPath knows
const SOURCE_PATH_PATTERN =
	/\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kts?|gradle|groovy|scala|swift|dart|exs?|php|cs|c|cc|cpp|h|hpp|astro|vue|svelte)$/i

// a value that no translated text looks like: 16 characters or more with a digit, and no space or escaped letter. the
// texts that Crowdin writes to show a translation in its place start with crwdns
const KEY_IN_TRANSLATION_PATTERN = /^(?=\D*\d)(?!crwdns\d)[!-[\]-~]{16,}$/

/**
 * Returns the settings of a text in the forms that any file can write, and in the form of the file's own type. A setting
 * whose name can't be a secret's name can be missing.
 */
export function findNamedSettings(searchedText: string, filePath = ""): NamedSetting[] {
	// read every name of a text only if one of them can be a secret's name, because that search takes the longest
	const hasSecretName = SECRET_NAME_PATTERN.test(searchedText)

	// the forms in which another text can take a credential's place, such as a field's name or a translation
	const possibleCredentials: NamedSetting[] = [
		...findCredentialSettings(searchedText, filePath),
		...(filePath.endsWith(".swift") || isSwiftSettingFile(filePath) ? swiftSettings(searchedText, filePath) : []),
		...toNamedSettings(searchedText.matchAll(PLACEHOLDER_DEFAULT_PATTERN)),
		...Array.from(searchedText.matchAll(SHORT_NAME_PATTERN), ([, , settingValue = ""]) => ({
			settingName: "password",
			settingValue,
			isCredentialPlace: true,
		})),
		...findCommandSettings(searchedText),
		...findFileSettings(searchedText, filePath),
	]
	const namedSettings = [
		...(hasSecretName ? findAssignedLiterals(searchedText.replace(SETTING_NAME_PATTERN, "")) : []),
		...findKeyArguments(searchedText),
		...(isRubyPath(filePath) || isRubyTemplate(filePath) ? findRubySettings(searchedText) : []),
		...possibleCredentials.filter(isCredentialShaped),
		...(hasSecretName ? findSettingLines(searchedText, filePath) : []),
	]

	// a translation has a text for people under a name such as password. only a key can be a secret there
	return isTranslationPath(filePath)
		? namedSettings.filter(({ settingValue }) => KEY_IN_TRANSLATION_PATTERN.test(settingValue))
		: namedSettings
}

// whether a value is no word, message, choice of rules such as required|min:8 or second name. the digits of an escaped
// letter such as \u00f1 don't count. a word with a capital is a credential at the place of one
function isCredentialShaped({ settingValue, isCredentialPlace }: NamedSetting): boolean {
	const isNoPlainWord = (isCredentialPlace ? /[\dA-Z]/ : /\d/).test(settingValue)
	return isNoPlainWord && !/[\s|]|\\u/.test(settingValue) && !SECOND_NAME_PATTERN.test(settingValue)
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

		// a path, a regular expression and a text that the code fills in are no credentials, but one can stand inside them
		if ((groups?.rawText && PATH_OR_REGEX_PATTERN.test(literalText)) || isInterpolatedLiteral(groups)) {
			return nestedLiterals
		}
		return [{ settingName: groups?.settingName ?? "", settingValue: literalText, isSingleQuoted }, ...nestedLiterals]
	})
}

// the text between a literal's quotes, whichever form the literal has
function toLiteralText(literalGroups: Record<string, string | undefined> = {}): string {
	const { rawText, tripleQuotedText, doubleQuotedText, singleQuotedText, templateText, escapedText } = literalGroups
	return rawText ?? tripleQuotedText ?? doubleQuotedText ?? singleQuotedText ?? templateText ?? escapedText ?? ""
}

// whether the code puts values into a literal, as in C#'s $"visits:{clinicId}"
function isInterpolatedLiteral(literalGroups: Record<string, string | undefined> = {}): boolean {
	return !!literalGroups.literalSigns?.includes("$") && toLiteralText(literalGroups).includes("{")
}

// the keys that code passes to the type that holds them
function findKeyArguments(searchedText: string): NamedSetting[] {
	return Array.from(searchedText.matchAll(KEY_ARGUMENT_PATTERN))
		.filter(({ groups }) => !isInterpolatedLiteral(groups))
		.map(({ groups }) => ({ settingName: "key", settingValue: toLiteralText(groups) }))
}

// the literal at the password's place of a call that logs a user in or opens a certificate
function findLoginPassword(searchedText: string, loginCall: string, nameOffset: number): NamedSetting[] {
	// read the literal at the place that the call has for the password
	const argumentPattern = ADDRESS_CALL_PATTERN.test(loginCall) ? THIRD_ARGUMENT_PATTERN : SECOND_ARGUMENT_PATTERN
	argumentPattern.lastIndex = nameOffset + loginCall.length
	const literalGroups = argumentPattern.exec(searchedText)?.groups
	if (!literalGroups || isInterpolatedLiteral(literalGroups)) {
		return []
	}

	// say that only a password can stand there
	const isSingleQuoted = isSingleQuotedLiteral(literalGroups.singleQuotedText, { searchedText, nameOffset })
	return [
		{ settingName: "password", settingValue: toLiteralText(literalGroups), isSingleQuoted, isCredentialPlace: true },
	]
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
	const isInsideLiteral = createLiteralRangeReader(searchedText, filePath)
	return Array.from(searchedText.matchAll(CREDENTIAL_SETTING_PATTERN)).flatMap(
		({ groups = {}, index }): NamedSetting[] => {
			// add the start of the name to its last word
			const { loginCall, credentialWord, pairSign, pairValue, earlierArguments } = groups
			if (loginCall && earlierArguments) {
				return findLoginPassword(searchedText, loginCall, index)
			}
			const textBefore = searchedText.slice(Math.max(0, index - NAME_START_LENGTH), index)
			const settingName = `${/\w*$/.exec(textBefore)?.[0]}${loginCall ?? credentialWord}`

			// a pair of source code outside a literal can assign a variable, and one with spaces can compare two columns of a
			// table
			if (pairValue) {
				const isCredentialPlace = CONNECTION_FIELD_PATTERN.test(textBefore)
				const isPairInText = !isSourceFile || isInsideLiteral(index)
				return isPairInText && (pairSign === "=" || isCredentialPlace)
					? [{ settingName, settingValue: pairValue, isCredentialPlace }]
					: []
			}

			// check the text around a literal
			if (!isCredentialLiteral({ settingName, textBefore, filePath, ...groups }) || isInterpolatedLiteral(groups)) {
				return []
			}
			const isSingleQuoted = isSingleQuotedLiteral(groups.singleQuotedText, { searchedText, nameOffset: index })
			return [{ settingName, settingValue: toLiteralText(groups), isSingleQuoted }]
		},
	)
}

// a credential's name, the text before its last word, and the text between the name and the literal and after it
type CredentialLiteralOptions = {
	settingName: string
	textBefore: string
	filePath: string
	connector?: string
	callEnd?: string
	itemEnd?: string
}

// whether the text around a literal says that the literal is the credential which the name before it names
function isCredentialLiteral(credentialLiteral: CredentialLiteralOptions): boolean {
	const { settingName, textBefore, filePath, connector = "", callEnd, itemEnd } = credentialLiteral
	// a call has the credential it is named after as its last argument
	if (connector.startsWith("(")) {
		return !!callEnd && CREDENTIAL_CALL_NAME_PATTERN.test(settingName)
	}

	// an entry of a C# dictionary has a quoted name and its value in braces
	if (itemEnd && isCsharpPath(filePath) && DICTIONARY_ENTRY_START_PATTERN.test(textBefore)) {
		return true
	}

	// a quoted name and its value are the only two arguments. a longer list can hold names alone
	return !connector.includes(",") || (!!callEnd && FIRST_ARGUMENT_START_PATTERN.test(textBefore))
}

// the complete setting lines of a text
function findSettingLines(searchedText: string, filePath: string): NamedSetting[] {
	const isInsideLiteral = createLiteralRangeReader(searchedText, filePath)
	const lineMatches = Array.from(searchedText.matchAll(SETTING_LINE_PATTERN)).filter((lineMatch) => {
		const [settingLine, , settingValue = ""] = lineMatch
		const isQuoted = QUOTED_SETTING_PATTERN.test(settingLine)
		if (isPhpPath(filePath) && !isQuoted && PHP_MEMBER_PATTERN.test(settingValue)) {
			return false
		}
		// a line of Ruby has no semicolon at its end, so it looks like a setting line. a value with no quote is code there,
		// as in token = params[:token], or a number
		const isRubyCode = isRubyPath(filePath) && !isQuoted && !NUMBER_PASSWORD_PATTERN.test(settingLine)
		if (isRubyCode && !isInsideLiteral(lineMatch.index)) {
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

/**
 * Checks whether a file holds code, whose unquoted values can be names of variables.
 */
export function isSourcePath(filePath: string): boolean {
	return SOURCE_PATH_PATTERN.test(filePath) || isPhpPath(filePath)
}

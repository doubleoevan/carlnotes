// the passwords of connection strings in source text, such as scheme://user:password@host
import { isPhpPath } from "./inspectionFileRules"
import { isPlaceholder, PHP_VARIABLE_PATTERN } from "./namedSecrets"
import { findOpenQuote } from "./namedSettings"

// the start of a connection string such as scheme://user:password@host, up to its password. Redis can have no user. a
// properties file can write a backslash before each colon
const CONNECTION_START_PATTERN = /\b[a-z][a-z0-9+.-]{1,20}\\?:\/\/[^\s:@/"'`]{0,128}:/

// a password with no quote in it
const PLAIN_PASSWORD_PATTERN = /[^\s@/"'`]{3,128}/

// a password in a string literal, which can hold any quote but the one that ends the literal. the nearest quote before
// the connection string opens the literal. the same quote ends it, with the same backslashes before it or, in a Rust raw
// string, the same hashes after it
const PASSWORD_AFTER_QUOTE_PATTERN =
	/(?<=(?<hashes>#*)(?<quote>\\*["'`])[^"'`\r\n]{0,300})(?:(?!(?<!\\)\k<quote>\k<hashes>)(?:\\[^\s@/]|[^\s@/\\])){3,128}/

// the same password if the nearest quote before it is only a part of the text, such as an apostrophe. the nearest quote
// after the @ then ends the literal, unless it is an apostrophe inside a word, as in the app's
const PASSWORD_BEFORE_QUOTE_PATTERN =
	/(?=[^\s@/]{3,128}@(?:[^"'`\r\n]|\b'\b){0,300}?(?<closingQuote>\\{0,8}(?!\b'\b)["'`])(?<closingHashes>#*))(?:(?!(?<!\\)\k<closingQuote>\k<closingHashes>)(?:\\[^\s@/]|[^\s@/\\])){3,128}/

// a password with no quote before its connection string on the line, as in a .env file. it can hold any quote
const UNQUOTED_PASSWORD_PATTERN = /(?<=^[^"'`\r\n]{0,300})[^\s@/]{3,128}/

// a connection string up to the @ after its password
const CONNECTION_PASSWORD_PATTERN = new RegExp(
	`${CONNECTION_START_PATTERN.source}(?<password>${PLAIN_PASSWORD_PATTERN.source}|${PASSWORD_AFTER_QUOTE_PATTERN.source}|${PASSWORD_BEFORE_QUOTE_PATTERN.source}|${UNQUOTED_PASSWORD_PATTERN.source})@`,
	"gm",
)

// a placeholder that the code fills in at the password's place of a connection string, as in {password} in Rust and
// Python and #{ENV['DB_PASSWORD']} in Ruby
const FILLED_PASSWORD_PATTERN = /^#?\{.*\}$/

/**
 * Returns the password of each connection string in a text, without the ones that a program fills in.
 */
export function findConnectionPasswords(searchedText: string, filePath: string): string[] {
	// PHP fills a variable into a connection string unless single quotes hold the string
	const isPhpText = isPhpPath(filePath)
	const connectionMatches = searchedText.includes("://") ? searchedText.matchAll(CONNECTION_PASSWORD_PATTERN) : []
	return Array.from(connectionMatches).flatMap((connectionMatch) => {
		const connectionPassword = toConnectionPassword(connectionMatch)

		// leave out a variable, a placeholder and a part that a program fills in
		const canHoldVariables = isPhpText && findOpenQuote(searchedText, connectionMatch.index) !== "'"
		const isPhpVariable = canHoldVariables && PHP_VARIABLE_PATTERN.test(connectionPassword)
		const isFilledPassword = isPhpVariable || FILLED_PASSWORD_PATTERN.test(connectionPassword)
		return connectionPassword && !isFilledPassword && !isPlaceholder(connectionPassword) ? [connectionPassword] : []
	})
}

// the password of a connection string. the colon inside a placeholder of C#, as in {user:uri}:{password:uri}, starts none
function toConnectionPassword({ 0: connectionText, groups }: RegExpMatchArray): string {
	const connectionPassword = groups?.password ?? ""
	const textBefore = connectionText.slice(0, connectionText.length - connectionPassword.length - 1)
	return /\{[^{}]*$/.test(textBefore) ? connectionPassword.replace(/^\w*\}:?/, "") : connectionPassword
}

// The shared inspection secret text pass: values in source text that look like a credential, and their redacted
// form.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { isPhpPath } from "./inspectionFileRules"
import { findNamedSettings, findOpenQuote, type NamedSetting } from "./namedSettings"

// provider key prefixes whose values are credentials wherever they appear, and a JSON web token's three parts. a token
// starts only where a run of token characters starts, so a long run is read once
const PROVIDER_SECRET_PATTERN =
	/\b(?:sk_live_|rk_live_|sk_test_|sk-ant-|sk-proj-|sk-|ghp_|gho_|ghs_|ghu_|github_pat_|xox[abposr]-|glpat-|whsec_|AKIA|ASIA|AIza)[A-Za-z0-9_\-.]{12,}|(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g

// the keys and salts of a WordPress site, which hold spaces and any sign but a quote. the text that WordPress puts in
// their place until a site has its own is shorter
const WORDPRESS_KEY_PATTERN =
	/\bdefine\(\s*["'](?:(?:SECURE_)?AUTH|LOGGED_IN|NONCE)_(?:KEY|SALT)["']\s*,\s*["']([^"'\r\n]{40,200})["']/g

// the token after Bearer, as an Authorization header writes it
const BEARER_TOKEN_PATTERN = /\bBearer[ \t]+([A-Za-z0-9._~+/-]{8,}=*)/g

// a private key block's first and last armor lines
const PRIVATE_KEY_BEGIN_PATTERN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/g
const PRIVATE_KEY_END_PATTERN = /-----END [A-Z ]*PRIVATE KEY-----/g

// the start of a connection string such as scheme://user:password@host, up to its password. a properties file can write
// a backslash before each colon
const CONNECTION_START_PATTERN = /\b[a-z][a-z0-9+.-]{1,20}\\?:\/\/[^\s:@/"'`]{1,128}:/

// a password with no quote in it
const PLAIN_PASSWORD_PATTERN = /[^\s@/"'`]{3,128}/

// a password in a string literal, which can hold any quote but the one that ends the literal. the nearest quote before
// the connection string opens the literal. the same quote ends it, with the same backslashes before it or, in a Rust raw
// string, the same hashes after it
const PASSWORD_AFTER_QUOTE_PATTERN =
	/(?<=(?<hashes>#*)(?<quote>\\*["'`])[^"'`\r\n]{0,300})(?:(?!\k<quote>\k<hashes>)(?:\\[^\s@/]|[^\s@/\\])){3,128}/

// the same password if the nearest quote before it is only a part of the text, such as an apostrophe. the nearest quote
// after the @ then ends the literal, unless it is an apostrophe inside a word, as in the app's
const PASSWORD_BEFORE_QUOTE_PATTERN =
	/(?=[^\s@/]{3,128}@(?:[^"'`\r\n]|\b'\b){0,300}?(?<closingQuote>\\{0,8}(?!\b'\b)["'`])(?<closingHashes>#*))(?:(?!\k<closingQuote>\k<closingHashes>)(?:\\[^\s@/]|[^\s@/\\])){3,128}/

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

// the names whose value is a secret, and the ones whose value is a password
const SECRET_NAME_PATTERN = /key|token|secret|passw(?:or)?d|passphrase|pwd|credential/i
const PASSWORD_NAME_PATTERN = /passw|passphrase|pwd/i

// values that only show where a secret goes or name one: placeholders, templates, one name in braces, URLs, a regular
// expression's class such as [a-z], the word password, the password fields' autocomplete tokens, environment variable
// names, and a storage key of lowercase words joined by dashes, dots, colons or underscores. a name and the word
// password can follow a shell's dollar sign. a value is hidden in every file, so the word password as a value would hide
// the code that checks passwords
const PLACEHOLDER_PATTERN =
	/placeholder|example|changeme|change_me|your[_-]|xxxx|dummy|redacted|\*{3,}|•|[$#]\{|\{\{|\[\^?[a-z0-9]-[a-z0-9]|^\{[\w.:?!]*\}$|^\{\$[\w>-]+\}$|^<.*>$|:\/\/|^(?:(?:current|new)-)?password$|^\$?(?:password|passw?d?|pwd)$/i
// the hash of the word password, which the user factory of older Laravel projects gives every user
const LARAVEL_PASSWORD_HASH_PATTERN = /^\$2y\$10\$92IXUNpkjO0rOQ5byMi\./
// the variables that PHP fills into a text, as in {$user} and $user->id, and a whole text that is a variable whose name
// says that it holds a password, as in $dbPassword and $db_pass. a dollar sign after a backslash starts no variable
const PHP_VARIABLE_PATTERN = /\{\$\w|(?<!\\)\$\w+\??->|^\$\w*(?:[a-z]P|_p)(?:ass(?:phrase|w(?:or)?d)?|wd)$/
// a value that is code: a property path such as env.DATABASE_PASSWORD
const PROPERTY_PATH_PATTERN = /^[A-Za-z_$][\w$]*(?:\.[\w$]+)+$/
const ENVIRONMENT_NAME_PATTERN = /^\$?(?:[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+|[A-Z]+)$/
const STORAGE_KEY_PATTERN = /^_?[a-z]+(?:[-_.:][a-z0-9]+)+$/

// a sentence or a title, and a word that says what a secret is. a value with both is a message for people, as in
// errors["password"] = "Password is required". a sentence alone can be a passphrase
const SENTENCE_PATTERN = /^[A-Z][a-z]+ [A-Za-z]/
const SECRET_WORD_PATTERN = /(?<![a-z])(?:pass(?:word|phrase)|key|token|secret|credential)s?(?![a-z])/i

// the characters a redacted value shows in place of the secret
const REDACTION_MARK = "••••"

/**
 * Returns each distinct secret-shaped value in the named files of a snapshot.
 */
export function findFileSecretValues(snapshotFiles: Map<string, string>, filePaths: Iterable<string>): string[] {
	// search one file at a time and collect garbage after each file's search
	const collectMemory = createMemoryCollection()
	const secretValues: string[] = []
	for (const filePath of new Set(filePaths)) {
		secretValues.push(...findSecretValues(snapshotFiles.get(filePath) ?? "", filePath))
		collectMemory()
	}
	return secretValues
}

/**
 * Returns a Security or Performance inspection's text with the given secret values, and each secret-shaped value, redacted, and any
 * other kind's text as it is.
 */
export function redactInspectionSecretValues(
	inspectionKind: InspectionKind,
	unredactedText: string,
	knownSecretValues: readonly string[] = [],
): string {
	return inspectionKind === "security" || inspectionKind === "performance"
		? redactSecretValues(unredactedText, knownSecretValues)
		: unredactedText
}

/**
 * Returns each distinct secret-shaped value in a text, placeholders left out.
 */
export function findSecretValues(searchedText: string, filePath = ""): string[] {
	// count provider keys, web tokens, private key blocks and the keys of WordPress wherever they appear
	const matchedValues = [
		...Array.from(searchedText.matchAll(PROVIDER_SECRET_PATTERN), ([providerSecret]) => providerSecret),
		...findPrivateKeyBlocks(searchedText),
	].filter((matchedValue) => !PLACEHOLDER_PATTERN.test(matchedValue))
	const wordPressKeys = Array.from(
		searchedText.matchAll(WORDPRESS_KEY_PATTERN),
		([, wordPressKey = ""]) => wordPressKey,
	)

	// list each bearer token that is no placeholder
	const bearerTokens = Array.from(
		searchedText.matchAll(BEARER_TOKEN_PATTERN),
		([, bearerToken = ""]) => bearerToken,
	).filter((bearerToken) => !isPlaceholder(bearerToken))

	// list each password of a connection string. PHP fills a variable into it unless single quotes hold the string
	const isPhpText = isPhpPath(filePath)
	const connectionPasswords = Array.from(searchedText.matchAll(CONNECTION_PASSWORD_PATTERN))
		.filter(({ groups, index: connectionStart }) => {
			const connectionPassword = groups?.password ?? ""

			// leave out a variable, a placeholder and a part that a program fills in
			const canHoldVariables = isPhpText && findOpenQuote(searchedText, connectionStart) !== "'"
			const isPhpVariable = canHoldVariables && PHP_VARIABLE_PATTERN.test(connectionPassword)
			return !isPhpVariable && !isPlaceholder(connectionPassword) && !FILLED_PASSWORD_PATTERN.test(connectionPassword)
		})
		.map(({ groups }) => groups?.password ?? "")

	// the value of each setting whose name and value say that it is a secret
	const namedValues = findNamedSettings(searchedText, filePath)
		.filter((namedSetting) => isNamedSecret(namedSetting, isPhpText && !namedSetting.isSingleQuoted))
		.map(({ settingValue }) => settingValue)

	// each value once
	return [...new Set([...matchedValues, ...wordPressKeys, ...bearerTokens, ...namedValues, ...connectionPasswords])]
}

// whether a value is a secret by its name, such as a password, or a key or token that is long and varied enough.
// a placeholder, a message, a property path and a text that PHP fills in are none
function isNamedSecret({ settingName, settingValue }: NamedSetting, canHoldVariables: boolean): boolean {
	// a name that names no secret and a value that only repeats its name are none
	if (!SECRET_NAME_PATTERN.test(settingName) || settingValue === settingName) {
		return false
	}

	// neither is a placeholder, a message about a secret or a property path. a header such as Token f944… starts like a
	// message, but a long word with a digit or with mixed case is a token
	const hasToken = settingValue.split(" ").some((word) => word.length >= 16 && /\d|[a-z][A-Z]/.test(word))
	const isMessage = !hasToken && SENTENCE_PATTERN.test(settingValue) && SECRET_WORD_PATTERN.test(settingValue)
	const isCodeReference =
		PROPERTY_PATH_PATTERN.test(settingValue) || (canHoldVariables && PHP_VARIABLE_PATTERN.test(settingValue))
	if (isPlaceholder(settingValue) || isMessage || isCodeReference) {
		return false
	}

	// count a password by its name, and a key or token by its length and variety. a storage key of PHP can have a
	// variable in it, as in orders-$userId
	const isStorageKey = STORAGE_KEY_PATTERN.test(canHoldVariables ? settingValue.replace(/\$\w+/g, "id") : settingValue)
	const isKeyOrToken = settingValue.length >= 16 && toEntropyBits(settingValue) >= 3 && !isStorageKey
	return PASSWORD_NAME_PATTERN.test(settingName) || isKeyOrToken
}

/**
 * Checks whether a value only shows where a secret goes.
 */
export function isPlaceholder(candidateSecret: string): boolean {
	return [PLACEHOLDER_PATTERN, LARAVEL_PASSWORD_HASH_PATTERN, ENVIRONMENT_NAME_PATTERN].some((placeholderPattern) =>
		placeholderPattern.test(candidateSecret),
	)
}

/**
 * Returns a secret's redacted form: its last four characters after the mark, or the mark alone if it is short.
 */
export function toRedactedSecret(secretValue: string): string {
	return secretValue.length >= 12 && !secretValue.includes("-----BEGIN")
		? `${REDACTION_MARK}${secretValue.slice(-4)}`
		: REDACTION_MARK
}

/**
 * Replaces every occurrence of each given secret value, and of each secret-shaped value the text holds, with its
 * redacted form, longest value first.
 */
export function redactSecretValues(unredactedText: string, knownSecretValues: readonly string[] = []): string {
	// a longer value first, so a value inside another never leaves part of the longer one
	const allValues = new Set([...knownSecretValues, ...findSecretValues(unredactedText)])
	const sortedValues = [...allValues]
		.filter(Boolean)
		.sort((firstSecretValue, secondSecretValue) => secondSecretValue.length - firstSecretValue.length)
	return sortedValues.reduce((redactedText, secretValue) => {
		// Preserve source positions after a multiline private key.
		return redactedText.split(secretValue).join(maskSourceSecret(secretValue))
	}, unredactedText)
}

/**
 * Returns a secret's redacted form on each of the secret's lines, so the text after it keeps its line numbers.
 */
export function maskSourceSecret(secretValue: string): string {
	// leave out a line break among the last four characters, which would add a line
	const redactedValue = toRedactedSecret(secretValue).replace(/[\r\n]/g, "")
	return secretValue.replace(/[^\r\n]+/g, () => redactedValue)
}

// the Shannon entropy of a value in bits a character, which separates random keys from words
function toEntropyBits(settingValue: string): number {
	// count each character, then sum each share's information
	const characterCounts = new Map<string, number>()
	for (const valueCharacter of settingValue) {
		characterCounts.set(valueCharacter, (characterCounts.get(valueCharacter) ?? 0) + 1)
	}
	// a rarer character has more bits
	return [...characterCounts.values()].reduce((entropyBits, characterCount) => {
		const characterShare = characterCount / settingValue.length
		return entropyBits - characterShare * Math.log2(characterShare)
	}, 0)
}

// each private key block, armor included, in one pass over the text: a first armor line with no last one after it ends
// the search, because no later block can close either
function findPrivateKeyBlocks(searchedText: string): string[] {
	// the armor patterns, each with its own search position
	const beginPattern = new RegExp(PRIVATE_KEY_BEGIN_PATTERN)
	const endPattern = new RegExp(PRIVATE_KEY_END_PATTERN)
	const privateKeyBlocks: string[] = []
	for (
		let beginArmorMatch = beginPattern.exec(searchedText);
		beginArmorMatch;
		beginArmorMatch = beginPattern.exec(searchedText)
	) {
		// the block runs to the nearest last armor line, and the next search starts after it
		endPattern.lastIndex = beginPattern.lastIndex
		const endArmorMatch = endPattern.exec(searchedText)
		if (!endArmorMatch) {
			break
		}

		// the whole block, and the next first armor line after it
		privateKeyBlocks.push(searchedText.slice(beginArmorMatch.index, endPattern.lastIndex))
		beginPattern.lastIndex = endPattern.lastIndex
	}
	return privateKeyBlocks
}

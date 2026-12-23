// The shared inspection secret text pass: values in source text that look like a credential, and their redacted
// form.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { findNamedSettings } from "./namedSettings"

// provider key prefixes whose values are credentials wherever they appear, and a JSON web token's three parts. a token
// starts only where a run of token characters starts, so a long run is read once
const PROVIDER_SECRET_PATTERN =
	/\b(?:sk_live_|rk_live_|sk_test_|sk-ant-|sk-proj-|sk-|ghp_|gho_|ghs_|ghu_|github_pat_|xox[abposr]-|glpat-|whsec_|AKIA|ASIA|AIza)[A-Za-z0-9_\-.]{12,}|(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g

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
	/placeholder|example|changeme|change_me|your[_-]|xxxx|dummy|redacted|\*{3,}|•|[$#]\{|\{\{|\[\^?[a-z0-9]-[a-z0-9]|^\{[\w.:?!]*\}$|^<.*>$|:\/\/|^(?:(?:current|new)-)?password$|^\$?(?:password|passw?d?|pwd)$/i
// a value that is code: a property path such as env.DATABASE_PASSWORD
const PROPERTY_PATH_PATTERN = /^[A-Za-z_$][\w$]*(?:\.[\w$]+)+$/
const ENVIRONMENT_NAME_PATTERN = /^\$?(?:[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+|[A-Z]+)$/
const STORAGE_KEY_PATTERN = /^[a-z]+(?:[-_.:][a-z0-9]+)+$/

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
export function findSecretValues(searchedText: string, filePath?: string): string[] {
	// provider keys, web tokens and private key blocks count wherever they appear
	const matchedValues = [
		...Array.from(searchedText.matchAll(PROVIDER_SECRET_PATTERN), ([providerSecret]) => providerSecret),
		...findPrivateKeyBlocks(searchedText),
	].filter((matchedValue) => !PLACEHOLDER_PATTERN.test(matchedValue))

	// a bearer token, and a connection string's password unless it only names one
	const bearerTokens = Array.from(
		searchedText.matchAll(BEARER_TOKEN_PATTERN),
		([, bearerToken = ""]) => bearerToken,
	).filter((bearerToken) => !isPlaceholder(bearerToken))
	const connectionPasswords = Array.from(
		searchedText.matchAll(CONNECTION_PASSWORD_PATTERN),
		({ groups }) => groups?.password ?? "",
	).filter(
		(connectionPassword) => !isPlaceholder(connectionPassword) && !FILLED_PASSWORD_PATTERN.test(connectionPassword),
	)

	// the value of each setting whose name and value say that it is a secret
	const namedValues = findNamedSettings(searchedText, filePath)
		.filter(({ settingName, settingValue }) => isNamedSecret(settingName, settingValue))
		.map(({ settingValue }) => settingValue)

	// each value once
	return [...new Set([...matchedValues, ...bearerTokens, ...namedValues, ...connectionPasswords])]
}

// whether a value under a name is a secret: the name says key, token, secret, password or credential, the value is no
// placeholder, message or property path, and it is a password or long and varied enough to be a key or token
function isNamedSecret(settingName: string, settingValue: string): boolean {
	// a name that names no secret and a value that only repeats its name are none
	if (!SECRET_NAME_PATTERN.test(settingName) || settingValue === settingName) {
		return false
	}

	// neither is a placeholder, a message about a secret or a property path. a header such as Token f944… starts like a
	// message, but a long word with a digit or with mixed case is a token
	const hasToken = settingValue.split(" ").some((word) => word.length >= 16 && /\d|[a-z][A-Z]/.test(word))
	const isMessage = !hasToken && SENTENCE_PATTERN.test(settingValue) && SECRET_WORD_PATTERN.test(settingValue)
	if (isPlaceholder(settingValue) || isMessage || PROPERTY_PATH_PATTERN.test(settingValue)) {
		return false
	}

	// a password by its name, or a key or token by its length and variety
	const isKeyOrToken =
		settingValue.length >= 16 && toEntropyBits(settingValue) >= 3 && !STORAGE_KEY_PATTERN.test(settingValue)
	return PASSWORD_NAME_PATTERN.test(settingName) || isKeyOrToken
}

/**
 * Checks whether a value only shows where a secret goes.
 */
export function isPlaceholder(candidateSecret: string): boolean {
	return PLACEHOLDER_PATTERN.test(candidateSecret) || ENVIRONMENT_NAME_PATTERN.test(candidateSecret)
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
	const redactedValue = toRedactedSecret(secretValue)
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

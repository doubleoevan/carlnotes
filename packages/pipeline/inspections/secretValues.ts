// The shared inspection secret text pass: values in source text that look like a credential, and their redacted
// form.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { appendItems } from "./appendItems"
import { findConnectionPasswords } from "./connectionPasswords"
import { findNamedSecrets, isPlaceholder, isPlainWordSecret, PLACEHOLDER_PATTERN } from "./namedSecrets"

// provider key prefixes whose values are credentials wherever they appear, the keys of RubyGems.org, Shopify and
// DigitalOcean, whose digits are hexadecimal, a SendGrid key's two parts and a JSON web token's three parts. a token
// starts only where a run of token characters starts, so a long run is read once
const PROVIDER_SECRET_PATTERN =
	/\b(?:(?:sk_live_|rk_live_|sk_test_|sk-ant-|sk-proj-|sk-|ghp_|gho_|ghs_|ghu_|github_pat_|xox[abposr]-|glpat-|whsec_|AKIA|ASIA|AIza)[A-Za-z0-9_\-.]{12,}|(?:rubygems|shp(?:at|ca|pa|ss)|do[opr]_v1)_[a-f0-9]{32,64}\b|SG\.[A-Za-z0-9_-]{16,32}\.[A-Za-z0-9_-]{32,64}|(?<!-)eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g

// the keys and salts of a WordPress site, which hold spaces and any sign but a quote. the text that WordPress puts in
// their place until a site has its own is shorter
const WORDPRESS_KEY_PATTERN =
	/\bdefine\(\s*["'](?:(?:SECURE_)?AUTH|LOGGED_IN|NONCE)_(?:KEY|SALT)["']\s*,\s*["']([^"'\r\n]{40,200})["']/g

// the token of an Authorization header after Bearer, or after Token if the name of the header stands before it
const BEARER_TOKEN_PATTERN =
	/(?:\bBearer[ \t]+|\bAuthorization["'\]]{0,2}\s*(?:=>|[:=,])\s*["'`]?Token[ \t]+)([A-Za-z0-9._~+/-]{8,}=*)/g

// a private key block's first and last armor lines
const PRIVATE_KEY_BEGIN_PATTERN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/g
const PRIVATE_KEY_END_PATTERN = /-----END [A-Z ]*PRIVATE KEY-----/g

// a whole word, and the sign and the word after it
const WORD_PAIR_PATTERN = /\w+(?=([ .-]\w+)?)/g

// the text right before a word that says the word is a secret: a quote, or a secret's name, as in the password is admin
const TEXT_BEFORE_SECRET_PATTERN =
	/["'`>]$|(?:key|token|secret|passw(?:or)?d|passphrase|pwd|credentials?|pepper)["'`\])]{0,2}\s*(?:=|:|is|of)?\s*$/i
// the most characters that such a text has
const TEXT_BEFORE_SECRET_LENGTH = 60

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
		appendItems(secretValues, findSecretValues(snapshotFiles.get(filePath) ?? "", filePath))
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

	// list each bearer token that is no placeholder and no word of a sentence, as in Bearer credentials.
	const bearerTokens = Array.from(
		searchedText.matchAll(BEARER_TOKEN_PATTERN),
		([, bearerToken = ""]) => bearerToken,
	).filter((bearerToken) => !isPlaceholder(bearerToken) && !isPlainWordSecret(bearerToken.replace(/\.$/, "")))

	// add the settings and the connection strings, and keep each value once
	const namedSecrets = findNamedSecrets(searchedText, filePath)
	const connectionPasswords = findConnectionPasswords(searchedText, filePath)
	return [...new Set([...matchedValues, ...wordPressKeys, ...bearerTokens, ...namedSecrets, ...connectionPasswords])]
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
 * redacted form, longest value first. A given value that is a word is replaced only where the text shows it as a value,
 * because a text about an app with the password admin can name its admin page.
 */
export function redactSecretValues(unredactedText: string, knownSecretValues: readonly string[] = []): string {
	const textSecretValues = new Set(findSecretValues(unredactedText))
	const allSecretValues = sortLongestFirst([...new Set([...knownSecretValues, ...textSecretValues])].filter(Boolean))
	const redactedText = allSecretValues
		.filter((secretValue) => !isPlainWordSecret(secretValue))
		// Preserve source positions after a multiline private key.
		.reduce(
			(maskedText, secretValue) => maskedText.split(secretValue).join(maskSourceSecret(secretValue)),
			unredactedText,
		)

	// a word that the text itself sets is masked wherever it stands
	const plainWordMatches = findPlainWordMatches(redactedText, allSecretValues.filter(isPlainWordSecret)).filter(
		({ plainWord, wordStart }) => {
			const textBefore = redactedText.slice(Math.max(0, wordStart - TEXT_BEFORE_SECRET_LENGTH), wordStart)
			return textSecretValues.has(plainWord) || TEXT_BEFORE_SECRET_PATTERN.test(textBefore)
		},
	)
	return maskPlainWordMatches(redactedText, plainWordMatches)
}

/**
 * Masks each value that is a word where it is no part of a longer word.
 */
export function maskPlainWords(unmaskedText: string, plainWords: readonly string[]): string {
	return maskPlainWordMatches(unmaskedText, findPlainWordMatches(unmaskedText, plainWords))
}

/**
 * Checks whether a text holds a secret value. A value that is a word counts only where it is no part of a longer word.
 */
export function hasSecretValue(searchedText: string, secretValue: string): boolean {
	return isPlainWordSecret(secretValue)
		? findPlainWordMatches(searchedText, [secretValue]).length > 0
		: searchedText.includes(secretValue)
}

/**
 * Returns the secret values with a longer one first, so a value inside another never leaves part of the longer one.
 */
export function sortLongestFirst(secretValues: readonly string[]): string[] {
	return secretValues.toSorted((firstSecret, secondSecret) => secondSecret.length - firstSecret.length)
}

// a value that is a word, and where it starts in a text
type PlainWordMatch = { plainWord: string; wordStart: number }

// find the words in one pass over the text, no matter how many words there are. a value can be two words, as in
// library-card
function findPlainWordMatches(searchedText: string, plainWords: readonly string[]): PlainWordMatch[] {
	const searchedWords = new Set(plainWords)
	if (!searchedWords.size) {
		return []
	}

	// look each word up with the one after it, then alone, and skip a word inside the match before it
	let lastMatchEnd = 0
	return Array.from(searchedText.matchAll(WORD_PAIR_PATTERN)).flatMap(
		({ 0: firstWord, 1: secondWord = "", index: wordStart }) => {
			const plainWord = [`${firstWord}${secondWord}`, firstWord].find((possibleWord) => searchedWords.has(possibleWord))
			if (!plainWord || wordStart < lastMatchEnd) {
				return []
			}

			// keep the word, and go on after it
			lastMatchEnd = wordStart + plainWord.length
			return [{ plainWord, wordStart }]
		},
	)
}

// the text with a mark in place of each match
function maskPlainWordMatches(unmaskedText: string, plainWordMatches: readonly PlainWordMatch[]): string {
	const textParts: string[] = []
	let copiedEnd = 0

	// copy the text before each match, and then the mark
	for (const { plainWord, wordStart } of plainWordMatches) {
		textParts.push(unmaskedText.slice(copiedEnd, wordStart), maskSourceSecret(plainWord))
		copiedEnd = wordStart + plainWord.length
	}
	return textParts.join("") + unmaskedText.slice(copiedEnd)
}

/**
 * Returns a secret's redacted form on each of the secret's lines, so the text after it keeps its line numbers.
 */
export function maskSourceSecret(secretValue: string): string {
	// leave out a line break among the last four characters, which would add a line
	const redactedValue = toRedactedSecret(secretValue).replace(/[\r\n]/g, "")
	return secretValue.replace(/[^\r\n]+/g, () => redactedValue)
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

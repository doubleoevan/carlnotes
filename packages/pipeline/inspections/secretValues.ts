// The shared inspection secret text pass: values in source text that look like a credential, and their redacted
// form.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { isPythonPackageFile } from "./packageManifestPaths"

// provider key prefixes whose values are credentials wherever they appear, and a JSON web token's three parts. a token
// starts only where a run of token characters starts, so a long run is read once
const PROVIDER_SECRET_PATTERN =
	/\b(?:sk_live_|rk_live_|sk_test_|sk-ant-|sk-proj-|sk-|ghp_|gho_|ghs_|ghu_|github_pat_|xox[abposr]-|glpat-|whsec_|AKIA|ASIA|AIza)[A-Za-z0-9_\-.]{12,}|(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g

// the token after Bearer, as an Authorization header writes it
const BEARER_TOKEN_PATTERN = /\bBearer[ \t]+([A-Za-z0-9._~+/-]{8,}=*)/g

// a private key block's first and last armor lines
const PRIVATE_KEY_BEGIN_PATTERN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/g
const PRIVATE_KEY_END_PATTERN = /-----END [A-Z ]*PRIVATE KEY-----/g

// a name, then a quoted literal assigned to it or given as its fallback after ?? or ||. the name is one run of name
// characters, so a long run of them is read once
const ASSIGNED_LITERAL_PATTERN =
	/\b([A-Za-z0-9_]+)["']?\s*(?:[:=]|\?\?|\|\|)\s*(?:"((?:[^"\\\r\n]|\\.){6,})"|'((?:[^'\\\r\n]|\\.){6,})'|`((?:[^`\\\r\n]|\\.){6,})`)/g

// an unquoted value alone on its line under an environment-style name, as a .env file or a YAML setting writes it, and
// a value that is code instead: a property path such as env.DATABASE_PASSWORD
const SETTING_LINE_PATTERN =
	/^[ \t]*(?:export[ \t]+)?([A-Z][A-Z0-9_]*)[ \t]*[:=][ \t]*["']?([^\s"'#,;()]{6,})["']?(?:[ \t]+#.*)?[ \t]*$/gim
// skip standalone comments and close each here document at its own delimiter
const embeddedTextPattern =
	/(?<![^\n])[ \t]*(?:\/\/|#(?=\s))[^\r\n]*|`(?:\\[\s\S]|[^`\\])*(?:`|$)|"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|'(?:\\[\s\S]|[^'\\])*(?:'|$)|<<[-~]?[ \t]*["']?(\w+)["']?[ \t]*\r?\n[\s\S]*?(?:(?<=\n)[ \t]*\1[ \t]*;?(?=\r?\n|$)|$)/g
const sourceReferencePattern = /^(?:[A-Za-z_$][\w$]*(?:\.[\w$]+)*!?(?:<[\w$.<>[\]|]+>)?|[\w$]+(?:\[\])+)$/
const PROPERTY_PATH_PATTERN = /^[A-Za-z_$][\w$]*(?:\.[\w$]+)+$/

// the password inside a connection string such as scheme://user:password@host, and the word that only names one
const CONNECTION_PASSWORD_PATTERN = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:@/"'`]{1,128}:([^\s@/"'`]{3,128})@/g
const PASSWORD_WORD_PATTERN = /^pass(?:word)?$/i

// the names whose value is a secret, and the ones whose value is a password
const SECRET_NAME_PATTERN = /key|token|secret|passw(?:or)?d|pwd|credential/i
const PASSWORD_NAME_PATTERN = /passw|pwd/i

// values that only show where a secret goes or name one: placeholders, templates, URLs, the password fields'
// autocomplete tokens, environment variable names, and a storage key of lowercase words joined by dashes, dots, colons
// or underscores
const PLACEHOLDER_PATTERN =
	/placeholder|example|changeme|change_me|your[_-]|xxxx|dummy|redacted|\*{3,}|•|\$\{|\{\{|^<.*>$|:\/\/|^(?:current|new)-password$/i
const ENVIRONMENT_NAME_PATTERN = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$|^[A-Z]+$/
const STORAGE_KEY_PATTERN = /^[a-z]+(?:[-_.:][a-z0-9]+)+$/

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
		([, connectionPassword = ""]) => connectionPassword,
	).filter(
		(connectionPassword) => !isPlaceholder(connectionPassword) && !PASSWORD_WORD_PATTERN.test(connectionPassword),
	)

	// advance through literal ranges once as the ordered settings are checked
	const embeddedText = searchedText.matchAll(embeddedTextPattern)
	let currentLiteral: RegExpExecArray | undefined
	// test bare references against the next enclosing literal
	function isEmbeddedSetting(settingOffset: number): boolean {
		while (!currentLiteral || currentLiteral.index + currentLiteral[0].length <= settingOffset) {
			currentLiteral = embeddedText.next().value
			if (!currentLiteral) {
				return false
			}
		}
		// distinguish a later literal from the one containing the setting
		return currentLiteral.index <= settingOffset
	}

	// collect both inline literals and complete setting lines
	const namedSettings = [
		...Array.from(
			searchedText.matchAll(ASSIGNED_LITERAL_PATTERN),
			([, settingName = "", doubleQuoted, singleQuoted, template]) => ({
				name: settingName,
				value: doubleQuoted ?? singleQuoted ?? template ?? "",
			}),
		),
		...Array.from(searchedText.matchAll(SETTING_LINE_PATTERN)).flatMap((settingMatch) => {
			const [settingLine, settingName = "", settingValue = ""] = settingMatch
			// keep bare source references outside embedded configuration readable
			const isSourceFile = filePath && /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|php|cs|astro|vue|svelte)$/i.test(filePath)
			const isBareReference = sourceReferencePattern.test(settingValue) && !/["']/.test(settingLine)
			if (isSourceFile && isBareReference && !isEmbeddedSetting(settingMatch.index)) {
				return []
			}
			// Keep type examples in documentation without exempting arbitrary credentials in prose.
			if (
				filePath &&
				/\.mdx?$/i.test(filePath) &&
				/^(?:string|number|boolean|unknown)$/.test(settingValue) &&
				!/["']/.test(settingLine)
			) {
				return []
			}
			// Keep quoted credentials and settings data in the redaction pass.
			return [{ name: settingName, value: settingValue }]
		}),
	]
	const namedValues = namedSettings
		.filter(({ name: settingName, value: settingValue }) => isNamedSecret(settingName, settingValue))
		.map(({ value }) => value)

	// each value once
	return [...new Set([...matchedValues, ...bearerTokens, ...namedValues, ...connectionPasswords])]
}

// whether a value under a name is a secret: the name says key, token, secret, password or credential, the value is no
// placeholder or property path, and it is a password or long and varied enough to be a key or token
function isNamedSecret(settingName: string, settingValue: string): boolean {
	// a name that names no secret, a placeholder, and a property path are no secret
	if (
		!SECRET_NAME_PATTERN.test(settingName) ||
		isPlaceholder(settingValue) ||
		PROPERTY_PATH_PATTERN.test(settingValue)
	) {
		return false
	}

	// a password by its name, or a key or token by its length and variety
	const isKeyOrToken =
		settingValue.length >= 16 && toEntropyBits(settingValue) >= 3 && !STORAGE_KEY_PATTERN.test(settingValue)
	return PASSWORD_NAME_PATTERN.test(settingName) || isKeyOrToken
}

// whether a value only shows where a secret goes
function isPlaceholder(candidateSecret: string): boolean {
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

// hide a continued registry URL even if the line breaks split its scheme or user information
function maskRegistryText(text: string): string {
	const maskUrls = (source: string): string =>
		source.replace(/https?:\/\/[^\s"'<>]+/gi, (url) => (/[@?#]/.test(url) ? "[redacted URL]" : url))
	// keep each original newline so that later evidence still points to its physical line
	const masked = text.replace(/^(?:[^\r\n]*\\[ \t]*\r?\n)+[^\r\n]*/gm, (entry) => {
		const joined = entry.replace(/\\[ \t]*\r?\n[ \t]*/g, "")
		return maskUrls(joined) === joined ? entry : entry.replace(/[^\r\n]+/g, "[redacted URL]")
	})
	return maskUrls(masked)
}

// keep private index credentials out of tools while preserving local verification
function maskPythonRegistryUrls(selectionFiles: Map<string, string>): Map<string, string> {
	let modelFiles = selectionFiles
	// Limit the URL pass to dependency inputs.
	for (const [path, text] of selectionFiles) {
		if (!isPythonPackageFile(path)) {
			continue
		}
		const masked = maskRegistryText(text)
		if (masked !== text) {
			// Copy the selection only when a value needs masking.
			if (modelFiles === selectionFiles) {
				modelFiles = new Map(selectionFiles)
			}
			modelFiles.set(path, masked)
		}
	}
	return modelFiles
}

// Share one masked view per pinned snapshot across prompts and discard it with the input.
const maskedSnapshotCache = new WeakMap<Map<string, string>, Map<string, string>>()

export function redactInspectionModelFiles(
	inspectionKind: InspectionKind,
	selectionFiles: Map<string, string>,
	snapshotFiles = selectionFiles,
): Map<string, string> {
	if (inspectionKind !== "security" && inspectionKind !== "performance") {
		return maskPythonRegistryUrls(selectionFiles)
	}
	const cachedFiles = snapshotFiles === selectionFiles ? maskedSnapshotCache.get(selectionFiles) : undefined
	if (cachedFiles) {
		return cachedFiles
	}
	// Mask copies even when a different file is the only place naming the credential.
	const secretValues = [...new Set(findFileSecretValues(snapshotFiles, snapshotFiles.keys()))].sort(
		(firstSecret, secondSecret) => secondSecret.length - firstSecret.length,
	)
	const maskedFiles = new Map(maskPythonRegistryUrls(selectionFiles))
	maskKnownValues(maskedFiles, secretValues)
	if (snapshotFiles === selectionFiles) {
		maskedSnapshotCache.set(selectionFiles, maskedFiles)
	}
	return maskedFiles
}

function maskSourceSecret(secretValue: string): string {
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

function maskKnownValues(maskedFiles: Map<string, string>, secretValues: string[]): void {
	const collectMemory = createMemoryCollection()
	let escapedPatterns: string[] = []
	let patternLength = 0
	function applyPatterns(): void {
		if (!escapedPatterns.length) {
			return
		}
		// match only escaped literal credentials and collect garbage after each file's replacement
		const secretPattern = new RegExp(escapedPatterns.join("|"), "g")
		for (const [filePath, fileText] of maskedFiles) {
			const maskedText = fileText.replace(secretPattern, (matchedValue) => maskSourceSecret(matchedValue))
			if (fileText !== maskedText) {
				maskedFiles.set(filePath, maskedText)
			}
			collectMemory()
		}
		// Release the compiled batch before collecting more literals.
		escapedPatterns = []
		patternLength = 0
	}
	for (const secretValue of secretValues) {
		// Bound compiled patterns, including unusually long private keys.
		const escapedSecret = RegExp.escape(secretValue)
		if (patternLength + escapedSecret.length > 32000) {
			applyPatterns()
		}
		if (escapedSecret.length > 32000) {
			for (const [filePath, fileText] of maskedFiles) {
				if (fileText.includes(secretValue)) {
					maskedFiles.set(
						filePath,
						fileText.replaceAll(secretValue, () => maskSourceSecret(secretValue)),
					)
				}
			}
			continue
		}
		// Keep each expression within the compiler limit.
		escapedPatterns.push(escapedSecret)
		patternLength += escapedSecret.length
	}
	applyPatterns()
}

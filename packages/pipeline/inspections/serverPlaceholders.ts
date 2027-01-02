// the placeholders that a model reads in place of a private repository's package servers, and the real names for people
import { toAuthSecretSignature } from "@carlnotes/server/hmac"

// the text that takes a credential's place for models and for people
export const HIDDEN_CREDENTIAL = "[hidden]"

// the words that take a placeholder's place where a sentence is spoken or chatted, or where a person may not read the
// code
const SPOKEN_SERVER_NAME = "your private package server"

// a placeholder in any letter case: its kind and its code of eight hexadecimal characters. any character can come
// before it, because an escaped slash ends with a letter, as in \u002F
const SERVER_PLACEHOLDER_PATTERN = /(?:private-server|path)-[\da-f]{8}(?![a-z\d])/gi
const WHOLE_PLACEHOLDER_PATTERN = /^(?:private-server|path)-[\da-f]{8}$/i

// a placeholder as an address holds it. a path's placeholder counts only after a separator, because an SVG can use such
// a name
const PLACEHOLDER_IN_ADDRESS_PATTERN =
	/private-server-[\da-f]{8}(?![a-z\d])|(?:[/:\\]|%2f|%3a)path-[\da-f]{8}(?![a-z\d])/i

// a whole address that holds a placeholder, or a placeholder alone: its scheme, its user, its host with a port, its
// path, and the text after the placeholders, which can be a file, a version, a query or a fragment. each part has a
// length limit, so a long text is read in linear time
const ADDRESS_WITH_PLACEHOLDER_PATTERN = new RegExp(
	[
		String.raw`(?:(?<![a-z\d+.-])[a-z\d+.-]{1,40}:\/\/|\\\\)?(?:[\w[\]${"$"}{}().:%-]{1,120}@)?`,
		String.raw`(?:private-server-[\da-f]{8}(?::\d{1,5})?(?:[/:\\]path-[\da-f]{8})?`,
		String.raw`|(?<![\w.-])[\w.-]{1,120}[/:]path-[\da-f]{8}|path-[\da-f]{8})(?![a-z\d])`,
		String.raw`(?:[/:\\@?#][^\s<>"'\`]{0,300}(?:[^\s<>"'\`()[\]{},;.:!?|\\]|(?<=\[hidden)\]))?`,
	].join(""),
	"gi",
)

type ServerPlaceholderKind = "private-server" | "path"

// the real name of each placeholder, as a finding stores them
export type ServerNames = Record<string, string>

// the placeholders of one repository
export type ServerPlaceholders = {
	// return the placeholder of a host or of an address's path, and keep the real name
	toServerPlaceholder: (placeholderKind: ServerPlaceholderKind, realName: string) => string
	// check whether a name is a host with a placeholder or a host below one, in any letter case
	isPrivateHost: (serverHost: string) => boolean
	// check whether a host with a placeholder is below a domain
	hasHostInDomain: (hostDomain: string) => boolean
	// the real name of each placeholder. a placeholder that two names share has none, because it can't tell them apart
	realNames: ReadonlyMap<string, string>
}

/**
 * Creates the placeholders of a repository. A placeholder depends on the repository, the name and the app's secret
 * alone, so every step and every later Inspection gives one server one placeholder.
 */
export function createServerPlaceholders(githubRepositoryId: number): ServerPlaceholders {
	const realNames = new Map<string, string>()
	const sharedPlaceholders = new Set<string>()
	const privateHosts = new Set<string>()
	const privateDomains = new Set<string>()

	function toServerPlaceholder(placeholderKind: ServerPlaceholderKind, realName: string): string {
		// a name that a setting and an address both hold can have its placeholder already
		if (WHOLE_PLACEHOLDER_PATTERN.test(realName)) {
			return realName
		}

		// sign the name with the app's secret, so nobody can find it by hashing a list of names. the repository's id gives
		// one server another placeholder in each repository
		const comparedName = toComparedName(placeholderKind, realName)
		const nameSignature = toAuthSecretSignature({
			value: JSON.stringify([githubRepositoryId, placeholderKind, comparedName]),
			purpose: "the placeholder of a private package server",
			encoding: "hex",
		})
		const serverPlaceholder = `${placeholderKind}-${nameSignature.slice(0, 8)}`

		// remember the host, because another file can name it with no scheme
		if (placeholderKind === "private-server") {
			addPrivateHost(comparedName)
		}

		// keep the first spelling of a name, and no name for a placeholder that a second name shares
		const knownRealName = realNames.get(serverPlaceholder) ?? realName
		if (toComparedName(placeholderKind, knownRealName) !== comparedName) {
			sharedPlaceholders.add(serverPlaceholder)
			realNames.delete(serverPlaceholder)
		} else if (!sharedPlaceholders.has(serverPlaceholder)) {
			realNames.set(serverPlaceholder, knownRealName)
		}

		// a shared placeholder still takes the name's place for a model
		return serverPlaceholder
	}

	// add a host and each domain above it
	function addPrivateHost(serverHost: string): void {
		if (!privateHosts.has(serverHost)) {
			privateHosts.add(serverHost)
			for (const hostDomain of listDomains(serverHost)) {
				privateDomains.add(hostDomain)
			}
		}
	}

	// a host counts with each domain above it
	return {
		toServerPlaceholder,
		isPrivateHost: (serverHost) =>
			listDomains(serverHost.toLowerCase()).some((hostDomain) => privateHosts.has(hostDomain)),
		hasHostInDomain: (hostDomain) => privateDomains.has(hostDomain.toLowerCase()),
		realNames,
	}
}

/**
 * Checks whether an address in a text holds a placeholder.
 */
export function hasServerPlaceholder(modelText: string): boolean {
	return PLACEHOLDER_IN_ADDRESS_PATTERN.test(modelText)
}

/** Collect each placeholder once, including paths in escaped addresses. */
export function collectServerPlaceholders(texts: string[]): string[] {
	const placeholders = new Set<string>()
	for (const text of texts) {
		// Ignore a path-like SVG identifier outside an address.
		if (hasServerPlaceholder(text)) {
			for (const match of text.match(SERVER_PLACEHOLDER_PATTERN) ?? []) {
				placeholders.add(match.toLowerCase())
			}
		}
	}
	return [...placeholders]
}

/**
 * Returns the real name of each placeholder that one of the texts holds, or null if the texts hold no known
 * placeholder.
 */
export function pickServerNames(
	modelTexts: (string | null | undefined)[],
	realNames: ReadonlyMap<string, string>,
): ServerNames | null {
	const serverNames: ServerNames = {}
	const writtenPlaceholders = modelTexts.flatMap((modelText) => modelText?.match(SERVER_PLACEHOLDER_PATTERN) ?? [])
	for (const writtenPlaceholder of writtenPlaceholders) {
		// read the placeholder in small letters, because a model can start one with a capital letter
		const serverPlaceholder = writtenPlaceholder.toLowerCase()
		const realName = realNames.get(serverPlaceholder)
		if (realName !== undefined) {
			serverNames[serverPlaceholder] = realName
		}
	}
	return Object.keys(serverNames).length ? serverNames : null
}

/**
 * Keeps the real name of each placeholder that a finding's text holds, beside the names that the finding has already.
 */
export function keepServerNames(
	inspectionFinding: { privateServerPlaceholders?: ServerNames | null },
	realNames: ReadonlyMap<string, string> | undefined,
): void {
	// read every text of the finding at once, so a new field needs no change here
	const serverNames = realNames?.size ? pickServerNames([JSON.stringify(inspectionFinding)], realNames) : null
	if (serverNames) {
		inspectionFinding.privateServerPlaceholders = { ...inspectionFinding.privateServerPlaceholders, ...serverNames }
	}
}

/**
 * Returns a text with the real name in each placeholder's place. A placeholder with no stored name stays.
 */
export function restoreServerNames(modelText: string, serverNames: ServerNames | null): string {
	return serverNames
		? modelText.replace(
				SERVER_PLACEHOLDER_PATTERN,
				(writtenPlaceholder) => serverNames[writtenPlaceholder.toLowerCase()] ?? writtenPlaceholder,
			)
		: modelText
}

/**
 * Returns a finding's row with the real name in each placeholder's place in all its text, and without the list of
 * names.
 */
export function restoreFindingServerNames<FindingRow extends { privateServerPlaceholders?: ServerNames | null }>({
	privateServerPlaceholders: serverNames,
	...findingRow
}: FindingRow): Omit<FindingRow, "privateServerPlaceholders"> {
	if (!serverNames) {
		return findingRow
	}

	// read every text of the row, so no read can forget a field
	const restoredFields = Object.entries(findingRow).map(([fieldName, fieldValue]) => [
		fieldName,
		typeof fieldValue === "string" ? restoreServerNames(fieldValue, serverNames) : fieldValue,
	])
	return Object.fromEntries(restoredFields) as typeof findingRow
}

/**
 * Returns a text that says "your private package server" in place of each address that holds a placeholder.
 */
export function toSpokenServerNames(modelText: string): string {
	return modelText.replace(ADDRESS_WITH_PLACEHOLDER_PATTERN, SPOKEN_SERVER_NAME)
}

/**
 * Returns the evidence of a script or a film with "your private package server" in each placeholder's place in all its
 * text.
 */
export function toSpokenEvidence<Evidence>(scriptEvidence: Evidence): Evidence {
	const spokenEvidenceText = JSON.stringify(scriptEvidence, (_fieldName, fieldValue) =>
		typeof fieldValue === "string" ? toSpokenServerNames(fieldValue) : fieldValue,
	)
	return JSON.parse(spokenEvidenceText) as Evidence
}

// two spellings of one host in capital and small letters are one name. a path stays as it is written
function toComparedName(placeholderKind: ServerPlaceholderKind, realName: string): string {
	return placeholderKind === "private-server" ? realName.toLowerCase() : realName
}

// list a host and each domain above it that has a dot. a text longer than a host name can be is no host
function listDomains(serverHost: string): string[] {
	const hostParts = serverHost.length <= 253 ? serverHost.split(".") : []
	return hostParts.slice(0, -1).map((_, i) => hostParts.slice(i).join("."))
}

// the servers that a package file names with no scheme, as a model may read them: the value of a setting such as
// proxyHost, and any other place that names a private host of the repository
import {
	ADDRESS_MASK,
	type AddressParts,
	isPublicHost,
	isVariableReference,
	readAddressParts,
	toModelAddress,
	unescapeAddress,
} from "./packageServerAddress"
import type { ServerPlaceholders } from "./serverPlaceholders"

// the name of a setting whose value is a host, and of one whose value is a server's address
const HOST_SETTING_NAME_PATTERN = toSettingNamePattern("hosts?|domains?|proxyhost|proxy|proxies|noproxy|whitelist")
const SERVER_SETTING_NAME_PATTERN = toSettingNamePattern(
	"registry|registries|repository|repositories|repos?|nexus|artifactory|feeds?|sources?|mirrors?|servers?|urls?|uris?|address|endpoints?|images?",
)

// a setting's value: an array, one item on each indented line, a quoted text, or a list with no space inside an item
const ARRAY_VALUE_PATTERN = String.raw`\[[^[\]{}]*\]`
const INDENTED_VALUE_PATTERN = String.raw`(?:\r?\n[ \t]+(?:-[ \t]+)?["']?[\w*.:-]+["']?[ \t]*(?![^\r\n]))+`
const QUOTED_VALUE_PATTERN = String.raw`"[^"\r\n]*"|'[^'\r\n]*'`
const LISTED_VALUE_PATTERN = String.raw`[^\s<>"',;|]+(?:[ \t]*[,;|][ \t]*[^\s<>"',;|]+)*`
const SETTING_VALUE_PATTERN = [
	ARRAY_VALUE_PATTERN,
	INDENTED_VALUE_PATTERN,
	QUOTED_VALUE_PATTERN,
	LISTED_VALUE_PATTERN,
].join("|")

// the four ways to write a setting: name = value, --name value, <name>value</name> and a pair of a name and a value in
// xml. a name is read from its first character alone and each gap has a limit, so a long text is read in linear time
const HOST_SETTING_PATTERN = toSettingPattern(HOST_SETTING_NAME_PATTERN)
const SERVER_SETTING_PATTERN = toSettingPattern(SERVER_SETTING_NAME_PATTERN)

// a text between its quotes, or an escape outside a text. an empty text and one with an escape count too, or the next
// text would start at a closing quote. an apostrophe after a letter, as in a comment's don't, starts no text. the
// length has a limit and an escaped quote starts no text, so a long line is read in linear time
const QUOTED_TEXT_PATTERN = /\\.|("|(?<!\w)')((?:\\.|(?!\1)[^\\\r\n]){0,500})\1/g

// the settings of a build script. the value can stand in any call of the setting's statement
const HOST_STATEMENTS = toStatementPatterns(HOST_SETTING_NAME_PATTERN)
const SERVER_STATEMENTS = toStatementPatterns(SERVER_SETTING_NAME_PATTERN)

// the text after a whole value: the end of its line, a closing sign or a comment. a sentence goes on with a word
const SETTING_END_PATTERN = /^[ \t]*(?:$|[\r\n]|[^\s\w])/

// an item of a value, and the wildcard before a domain. the semicolon of an xml character ends no item
const SETTING_VALUE_ITEM_PATTERN = /(?:&#?\w+;|[^\s,;|"'[\]])+/g
const DOMAIN_WILDCARD_PATTERN = /^(?:\*?\.)?/

// an address with a scheme, and a package that a manifest names by a protocol, as in npm:http-proxy@1.18.1
const SCHEME_PATTERN = /^[a-z][a-z\d+.-]*:\/\//i
const PACKAGE_PROTOCOL_PATTERN = /^(?:npm|jsr|workspace|file|link|portal|patch|catalog|git[\w+]*|bitbucket):/

// a host name with a dot, and the texts that only look like one: a version, a file's name and a reversed domain
const DOTTED_HOST_PATTERN = /^[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+$/u
const VERSION_PATTERN = /^v?\d+\.(?:\d|x\b)/i
const FILE_NAME_PATTERN =
	/\.(?:[cm]?[jt]sx?|vue|svelte|json5?|ya?ml|toml|xml|xsd|html?|css|md|txt|lock|cfg|ini|conf|config|properties|gradle|kts?|java|jar|war|pom|py|pyi|whl|rs|go|rb|php|sh|bat|cmd|ps1|exe|dll|cs|fs|vb|csproj|props|targets|slnx?|nupkg|zip|t?gz|tar|png|jpe?g|gif|svg|ico|webp|sqlite3?|db|env)$/i
const REVERSED_DOMAIN_PATTERN = /^(?:com|org|net|edu|gov|io)\./

// an address of a private network, which almost no version of a package looks like
const PRIVATE_IP_PATTERN = /^(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2}$/

// the last part of a host name that needs neither a port nor a path to look like one
const DOMAIN_ENDING_PATTERN =
	/\.(?:com|net|org|io|dev|cloud|app|local|localdomain|internal|intranet|corp|lan|home|example|test|co|ai|eu|de|uk|fr|nl|se|ch|at|be|es|pl|au|ca|us|jp|in|br)$/

// a value of a host setting that names no host
const NO_HOST_PATTERN = /^(?:true|false|none|null|auto|all|any|latest|next|beta|canary|default|local|lan|tunnel|\d+)$/i

// a dotted name that is all in small or all in capital letters, with its wildcard, its port and its path. a name in
// mixed letters is a namespace or a class
const KNOWN_HOST_PATTERN =
	/(?<![\w.$-])(\*?\.)?((?:[a-z\d_-]+(?:\.[a-z\d_-]+)+|[A-Z\d_-]+(?:\.[A-Z\d_-]+)+)(?![\w-]|\.[\w-])(?:(?::\d+)?\/[^\s<>"'`]*[^\s<>"'`()[\]{},;.:|\\])?)/g

// the name of an entry in a JSON table of hosts, and the names of a credential's own fields inside an entry
const ENTRY_NAME_PATTERN = /(?<=")[^"\\\s]+(?="\s*:)/g
const CREDENTIAL_FIELD_PATTERN =
	/^(?:username|password|token|(?:access|refresh)-token|consumer-(?:key|secret)|local_(?:cert|pk)|passphrase)$/

// a build script quotes its values, because a name without quotes is code. the entries of a JSON table can be named
// after hosts
type ReplaceServerSettingsOptions = { packageText: string; isBuildScript?: boolean; hostTablePattern?: RegExp }

/**
 * Returns a package file's text with a model's view of each server that a setting names with no scheme. A public
 * repository keeps the server and hides its credential alone.
 */
export function replaceServerSettings(
	{ packageText, isBuildScript, hostTablePattern }: ReplaceServerSettingsOptions,
	serverPlaceholders?: ServerPlaceholders,
): string {
	// read a build script by its statements
	if (isBuildScript) {
		const textWithModelHosts = replaceStatementServers(packageText, {
			statementPatterns: HOST_STATEMENTS,
			serverPlaceholders,
		})
		return replaceStatementServers(textWithModelHosts, { statementPatterns: SERVER_STATEMENTS, serverPlaceholders })
	}

	// replace the host that each entry of a table of hosts is named after
	const textWithModelEntryNames = hostTablePattern
		? packageText.replace(
				hostTablePattern,
				(_, tableStart: string, hostTable: string) =>
					tableStart +
					hostTable.replace(ENTRY_NAME_PATTERN, (entryName) => toModelEntryName(entryName, serverPlaceholders)),
			)
		: packageText

	// replace each host of a host setting, and each value of a server setting that looks like an address
	const textWithModelHosts = textWithModelEntryNames.replace(
		HOST_SETTING_PATTERN,
		(settingText, settingStart: string, settingValue: string, settingOffset: number) => {
			const settingEnd = settingOffset + settingText.length
			const isWholeValue = SETTING_END_PATTERN.test(textWithModelEntryNames.slice(settingEnd, settingEnd + 80))
			const settingName = readSettingName(settingStart)
			return settingStart + toModelHosts(settingValue, { settingName, isWholeValue, serverPlaceholders })
		},
	)
	return textWithModelHosts.replace(
		SERVER_SETTING_PATTERN,
		(_, settingStart: string, settingValue: string) =>
			settingStart +
			settingValue.replace(SETTING_VALUE_ITEM_PATTERN, (serverAddress) =>
				toModelServer(serverAddress, serverPlaceholders),
			),
	)
}

/**
 * Returns a package file's text with the placeholder of each host that an address of the same repository names. A host
 * below a private one and a wildcard domain above one count too.
 */
export function replaceKnownHosts(packageText: string, serverPlaceholders: ServerPlaceholders): string {
	return packageText.replace(KNOWN_HOST_PATTERN, (hostText: string, wildcardText = "", serverAddress: string) => {
		const addressParts = readAddressParts(serverAddress)
		if (!addressParts) {
			return hostText
		}

		// a wildcard's domain counts if it holds a private host
		const isKnownHost = serverPlaceholders.isPrivateHost(addressParts.host)
		const isKnownDomain = !!wildcardText && serverPlaceholders.hasHostInDomain(addressParts.host)
		return isKnownHost || isKnownDomain ? wildcardText + toModelAddress(addressParts, serverPlaceholders) : hostText
	})
}

// replace the quoted servers after the first setting of each statement of a build script
function replaceStatementServers(
	packageText: string,
	{
		statementPatterns,
		serverPlaceholders,
	}: { statementPatterns: StatementPatterns; serverPlaceholders?: ServerPlaceholders },
): string {
	const replaceServers = (statementText: string): string => {
		const settingMatches = [...statementText.matchAll(statementPatterns.settingName)]
		const [firstSetting] = settingMatches
		if (!firstSetting) {
			return statementText
		}

		// find each string that the script assigns to a host setting, by its place
		const hostSettings = statementPatterns === HOST_STATEMENTS ? settingMatches : []
		const hostSettingNames = new Map(
			hostSettings.map(({ 0: settingName, index: settingNameStart }) => [
				findAssignedStringStart(statementText, settingNameStart + settingName.length),
				settingName,
			]),
		)

		// replace the server in each quoted string. the string that holds the first setting's name stays
		const firstSettingEnd = firstSetting.index + firstSetting[0].length
		return statementText.replace(QUOTED_TEXT_PATTERN, (quotedText, quoteMark, stringText, stringStart) => {
			if (!quoteMark || stringStart < firstSettingEnd) {
				return quotedText
			}

			// read an assigned string as a host. any other string has to look like an address
			const settingName = hostSettingNames.get(stringStart)
			const modelText = settingName
				? toModelHosts(stringText, { settingName, isWholeValue: true, serverPlaceholders })
				: toModelServer(stringText, serverPlaceholders)
			return quoteMark + modelText + quoteMark
		})
	}

	// read one statement after another
	return splitStatements(packageText, statementPatterns.statementEnd).map(replaceServers).join("")
}

// split a build script at the end of each statement. a semicolon in a quoted text ends none
function splitStatements(packageText: string, statementEndPattern: RegExp): string[] {
	const statementStarts = [0]
	for (const statementMatch of packageText.matchAll(statementEndPattern)) {
		if (statementMatch.groups?.end) {
			statementStarts.push(statementMatch.index)
		}
	}

	// cut the script at each start
	return statementStarts.map((statementStart, i) => packageText.slice(statementStart, statementStarts[i + 1]))
}

// return the place of the string that a script assigns to the name before it, with a type or without one
function findAssignedStringStart(statementText: string, settingEnd: number): number | undefined {
	const assignmentMatch = /^["']?\s*(?::\s*\w+\??\s*)?[=:]\s*(?=["'])/.exec(statementText.slice(settingEnd))
	return assignmentMatch ? settingEnd + assignmentMatch[0].length : undefined
}

type ToModelHostsOptions = {
	// the setting's name as it is written
	settingName: string
	// whether nothing but the end of the setting follows the value
	isWholeValue: boolean
	serverPlaceholders?: ServerPlaceholders
}

// return the value of a host setting as a model may read it
function toModelHosts(
	settingValue: string,
	{ settingName, isWholeValue, serverPlaceholders }: ToModelHostsOptions,
): string {
	// leave an address with a scheme to the search for addresses. a package can have the name of a host setting, as
	// http-proxy does, and its value then starts with a protocol
	const [quoteMark = ""] = /^["']?/.exec(settingValue) ?? []
	const unquotedValue = settingValue.slice(quoteMark.length, settingValue.length - quoteMark.length)
	if (SCHEME_PATTERN.test(unescapeAddress(unquotedValue)) || PACKAGE_PROTOCOL_PATTERN.test(unquotedValue)) {
		return settingValue
	}

	// read everything before the last at sign as the credential of one proxy
	if (unquotedValue.includes("@")) {
		return quoteMark + toModelProxy(unquotedValue, serverPlaceholders) + quoteMark
	}

	// count a name with no dot only as the whole value of a setting whose name ends with host or hostname, and never as
	// the value of a command's option
	const isSingleHostSetting =
		isWholeValue && /hosts?(?:[._-]?names?)?$/i.test(settingName) && !settingName.startsWith("--")
	return settingValue.replace(SETTING_VALUE_ITEM_PATTERN, (settingValueItem) => {
		// keep the wildcard before a domain
		const [wildcardText = ""] = DOMAIN_WILDCARD_PATTERN.exec(settingValueItem) ?? []
		const hostParts = readBareAddress(settingValueItem.slice(wildcardText.length))
		return hostParts &&
			canBeHost(hostParts, { isSingleHost: isSingleHostSetting && settingValueItem === unquotedValue })
			? wildcardText + (toModelAddress(hostParts, serverPlaceholders) ?? settingValueItem.slice(wildcardText.length))
			: settingValueItem
	})
}

// return the name of an entry in a table of hosts as a model may read it. a field of a credential keeps its name
function toModelEntryName(entryName: string, serverPlaceholders?: ServerPlaceholders): string {
	const hostParts = CREDENTIAL_FIELD_PATTERN.test(entryName) ? undefined : readBareAddress(entryName)
	return hostParts && canBeHost(hostParts, { isSingleHost: true })
		? (toModelAddress(hostParts, serverPlaceholders) ?? entryName)
		: entryName
}

// return the address of a proxy with a credential as a model may read it
function toModelProxy(proxyText: string, serverPlaceholders?: ServerPlaceholders): string {
	const credentialEnd = proxyText.lastIndexOf("@")
	const proxyCredential = proxyText.slice(0, credentialEnd)
	const hostParts = readBareAddress(proxyText.slice(credentialEnd + 1))
	if (hostParts && (isVariableReference(hostParts.host) || canBeHost(hostParts, { isSingleHost: true }))) {
		return toModelAddress({ ...hostParts, credential: proxyCredential }, serverPlaceholders) ?? proxyText
	}

	// a colon tells a password from a package's version, as in 1.18.1(debug@4.3.4). a list keeps its lines
	return proxyCredential.includes(":") ? proxyText.replace(/[^\r\n]+/g, ADDRESS_MASK) : proxyText
}

// check whether the value of a host setting names a host. a name with no dot, and one that ends like a file, as in
// mirror.acme.sh, needs a port or has to be the only value
function canBeHost(hostParts: AddressParts, { isSingleHost }: { isSingleHost: boolean }): boolean {
	// a colon before anything but a port belongs to a package's coordinate, and a number alone after a slash to a network
	if (hostParts.pathStart === ":" || /^\d+$/.test(hostParts.path) || NO_HOST_PATTERN.test(hostParts.host)) {
		return false
	}

	// accept a name with a dot, a private ip address, and any other name with a port or alone
	return (
		isDottedHost(hostParts.host) ||
		PRIVATE_IP_PATTERN.test(hostParts.host) ||
		(/^[a-z][\w.-]*$/i.test(hostParts.host) && (!!hostParts.port || isSingleHost))
	)
}

// return the value of a server setting as a model may read it. the value has to look like an address as a whole,
// because such a setting can hold a folder, a package or a version too
function toModelServer(serverAddress: string, serverPlaceholders?: ServerPlaceholders): string {
	const addressParts = readBareAddress(serverAddress)
	return (
		(addressParts && isServerAddress(addressParts) && toModelAddress(addressParts, serverPlaceholders)) || serverAddress
	)
}

function isServerAddress(addressParts: AddressParts): boolean {
	// a user name with no password can be the start of an email address
	const { credential: addressCredential, host: addressHost, port: addressPort } = addressParts
	const hasUserNameOnly = addressCredential !== undefined && !addressCredential.includes(":")
	if (!["", "/"].includes(addressParts.pathStart) || hasUserNameOnly) {
		return false
	}

	// Hide explicit server credentials and ports even when the host ends like a source filename.
	if (
		addressCredential?.includes(":") ||
		(addressPort && DOTTED_HOST_PATTERN.test(addressHost) && !VERSION_PATTERN.test(addressHost))
	) {
		return true
	}

	// a port, a path or the end of a common domain tells a server from another dotted name. a name with a capital letter
	// is a class or a namespace, unless it has a port
	const hasServerPart =
		!!addressPort || !!addressParts.path || DOMAIN_ENDING_PATTERN.test(addressHost) || isPublicHost(addressHost)
	const isNamespace = REVERSED_DOMAIN_PATTERN.test(addressHost) || (!addressPort && /\p{Lu}/u.test(addressHost))
	const isServerName = isDottedHost(addressHost) && !isNamespace
	return PRIVATE_IP_PATTERN.test(addressHost) || (isServerName && hasServerPart)
}

// check whether a name with a dot can be a host's name
function isDottedHost(hostName: string): boolean {
	return DOTTED_HOST_PATTERN.test(hostName) && !VERSION_PATTERN.test(hostName) && !FILE_NAME_PATTERN.test(hostName)
}

// return the parts of an address that a file writes with no scheme, or undefined for any other text
function readBareAddress(addressText: string): AddressParts | undefined {
	const plainAddress = unescapeAddress(addressText)
	return /\/\/|\\/.test(plainAddress) ? undefined : readAddressParts(plainAddress)
}

// return the name at the start of a setting
function readSettingName(settingStart: string): string {
	return /^[\w.-]*/.exec(settingStart)?.[0] ?? ""
}

// return the pattern of a setting's name that ends with one of the given words. a word starts at the name's start,
// after a separator or at a capital letter, so ghost is no host
function toSettingNamePattern(lastSettingWords: string): string {
	const addressWords = "names?|urls?|uris?|address|server|endpoint|base"
	return String.raw`[\w.-]*${toWordPattern(lastSettingWords)}(?:[._-]?${toWordPattern(addressWords)}){0,2}`
}

// return the pattern of a word in small letters, in capitals or with a capital first letter
function toWordPattern(settingWords: string): string {
	const capitalWords = settingWords.replace(/(?<=^|\|)[a-z]/g, (firstLetter) => firstLetter.toUpperCase())
	return `(?:(?<![a-z])(?:${settingWords})|(?<![A-Z])(?:${settingWords.toUpperCase()})|(?:${capitalWords}))`
}

function toSettingPattern(settingName: string): RegExp {
	// the first way needs an xml element's name, and a name inside a longer one never starts a setting
	const xmlElementPattern = String.raw`(?<=<)${settingName}(?:\s[^<>]{0,300})?>\s*`
	const namedPairPattern = String.raw`["'][^<>]{0,300}?\svalue\s*=\s*|<\/(?:name|key)>\s*<value>\s*`
	const assignmentPattern = String.raw`["']?[ \t]*[=:][ \t]*|[ \t]{1,4}(?<=--[\w-]{1,80}[ \t]{1,4})`
	const settingStartPattern = String.raw`${xmlElementPattern}|(?<![\w./@-])${settingName}(?:${assignmentPattern}|${namedPairPattern})`
	return new RegExp(`(${settingStartPattern})(${SETTING_VALUE_PATTERN})`, "g")
}

type StatementPatterns = {
	settingName: RegExp
	// a quoted text or the end of a statement
	statementEnd: RegExp
}

function toStatementPatterns(settingName: string): StatementPatterns {
	// a semicolon ends a statement before another setting, which can have a type. the end of a line does too, unless the
	// next line starts with a dot or an elvis operator
	const nextSetting = String.raw`\s*(?:\w+\s+)?${settingName}\s*[=:]`
	const statementEnd = String.raw`;(?=${nextSetting})|\r?\n(?![ \t]*(?:\.|\?:))`
	return {
		settingName: new RegExp(String.raw`(?<![\w./@-])${settingName}(?![\w-])`, "g"),
		statementEnd: new RegExp(`${QUOTED_TEXT_PATTERN.source}|(?<end>${statementEnd})`, "g"),
	}
}

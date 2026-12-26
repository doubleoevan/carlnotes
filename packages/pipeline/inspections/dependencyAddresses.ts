// the addresses in the package files of a repository as a model may read them, for every ecosystem: a private server
// gets a placeholder, a public one stays, and a credential is hidden
import {
	ADDRESS_MASK,
	type AddressParts,
	isPublicHost,
	isVariableReference,
	readAddressParts,
	toCharacter,
	toModelAddress,
	unescapeAddress,
} from "./packageServerAddress"
import { replaceKnownHosts, replaceServerSettings } from "./packageServerSettings"
import type { RepositoryMetadata } from "./repositoryReader"
import { createServerPlaceholders, type ServerPlaceholders } from "./serverPlaceholders"

// the repository that the package files belong to: its id, which gives it placeholders of its own, and its visibility
export type PackageRepository = Pick<RepositoryMetadata, "githubRepositoryId" | "visibility">

// the text of a package file and the way to read it
export type PackageText = {
	packageText: string
	// a build script quotes its values, because a name without quotes is code
	isBuildScript?: boolean
	// the settings that name package servers in a file that is mostly about something else
	settingPattern?: RegExp
	// the JSON tables whose entries are named after hosts. the first group is a table's name and the second its entries
	hostTablePattern?: RegExp
}

// each text as a model may read it, in the order of the package texts, and the real name of each placeholder
type ModelPackageTexts = { modelTexts: string[]; realNames: ReadonlyMap<string, string> }

// a colon, a slash and an at sign as a file can write them: as they are, after a backslash, as TOML's or JSON's escape,
// or as an XML character reference
const COLON_PATTERN = String.raw`(?:\\?:|\\u(?:0000)?003a|&#(?:58|x3a);)`
const SLASH_PATTERN = String.raw`(?:\\?\/|\\u(?:0000)?002f|&#(?:47|x2f);)`
const AT_SIGN_PATTERN = String.raw`(?:@|\\u(?:0000)?0040|&#(?:64|x40);)`

// a scheme with its source prefixes, as in git+https://, as it is or percent-encoded. a run of its characters is read
// from the first one alone, so a long run is read once
const SCHEME_PATTERN = String.raw`(?<![a-z\d+.-])[a-z\d+.-]+(?:${COLON_PATTERN}${SLASH_PATTERN}{2}|%3a%2f%2f)`

// the start of an address up to its credential or its host
const ADDRESS_START_PATTERN = [
	SCHEME_PATTERN,
	// an ssh address as in git@host:path. another user needs a full host name, because a lockfile writes kit@npm:^1.0
	// and kit@1.2.3: too
	String.raw`(?<![\w.-])(?=git${AT_SIGN_PATTERN}[\w.-]+${COLON_PATTERN}[^\s"'<>:/]{1,200}\/|[\w.-]+${AT_SIGN_PATTERN}(?!v?\d+\.\d)[\w-]+\.[\w.-]+${COLON_PATTERN}(?:[\w~$@]|#\{))`,
	// a Windows network folder as in \\server\packages, or the same with each backslash escaped
	String.raw`(?<=^|["'\s>;=,(]|file:)(?:\\\\(?=[\w.-]+\\[\w$.-])|\\{4}(?=[\w.-]+\\\\[\w$.-]))`,
	// an address with no scheme as Yarn writes one, in quotes or as a setting's name, and as npm config set takes one
	String.raw`(?<=["'])\/\/(?=[\w-]+(?:\.[\w-]+)+[/:"'])`,
	String.raw`(?<=[ \t])\/\/(?=[\w.-]{1,253}(?::\d{1,5})?\/[^\s"']{0,200}:_)`,
	String.raw`\/\/(?<=^[ \t]*\/\/)(?=[\w-]+\.[\w-]\S*:[ \t]*$)`,
].join("|")

// the rest of an address, up to a space, an angle bracket, a double quote, a semicolon or the next address. the
// punctuation that closes an address stays outside it, unless it closes a reference to a property
const CLOSING_PUNCTUATION = String.raw`()[\]{},.:|'\`\\`
const ADDRESS_REST_PART_PATTERN = [
	String.raw`\$\{[^{}\s"]*\}|\$\([^()\s"]*\)|\{[\w.-]*\}|\[[\w.:-]*\]`,
	String.raw`&(?:[a-z]+|#\w+);|[^\s<>";${CLOSING_PUNCTUATION}]`,
].join("|")
const NEXT_SCHEME_PATTERN = new RegExp(SCHEME_PATTERN, "i")
const ADDRESS_REST_PATTERN = new RegExp(
	`(?:[${CLOSING_PUNCTUATION}]*(?!${SCHEME_PATTERN})(?:${ADDRESS_REST_PART_PATTERN}))*`,
	"iy",
)

// the rest of a percent-encoded address, which ends at the first character that an encoded text can't hold
const ENCODED_ADDRESS_REST_PATTERN = /[\w.~%!*+-]*/y
const ENCODED_CHARACTER_PATTERN = /%([2-7][\da-f])/gi

// everything that can belong to an address: up to the quote that closes it on its line, or up to a space or an angle
// bracket. a password can hold any other character
const WHOLE_ADDRESS_PATTERN = new RegExp(
	String.raw`(?<=("""|'''|["']))(?:(?!\1)(?:\\.|[^\\\r\n]))+|[^\s<>]*[^\s<>";${CLOSING_PUNCTUATION}]`,
	"y",
)

// up to four more words of a password with spaces, with the at sign and the host that end it
const PASSWORD_WORD_PATTERN = "[^\\s<>\"'`@]"
const PASSWORD_WORDS_PATTERN = new RegExp(
	`(?!${SCHEME_PATTERN})${PASSWORD_WORD_PATTERN}*(?: (?!${SCHEME_PATTERN})${PASSWORD_WORD_PATTERN}+){1,4}@[^\\s<>"';,]*[^\\s<>";${CLOSING_PUNCTUATION}]`,
	"iy",
)

// the characters after an address in which the end of its password is searched
const PASSWORD_SEARCH_LENGTH = 1000

// an at sign that an npm scope, a version or the revision of a git repository explains. each number of a version is
// read whole, because an address such as 10.20.30.40 is no version
const EXPLAINED_AT_SIGN_PATTERN =
	/(?<=^|[/"'\s])@[\w.-]+(?=\/|%2f)|@(?=v?\d+\.\d+(?!\d)(?:\.\d+(?!\d))?(?!\.\d|[\w.-]*[@:]))|(?<=\.git)@/gi

// a run of lines that a backslash at the end of a line continues. a blank line after the backslash is part of the run,
// as TOML reads it
const CONTINUED_LINES_PATTERN = /^(?:[^\r\n]*\\[ \t]*\r?\n(?:[ \t]*\r?\n)*)+[^\r\n]*/gm
const LINE_CONTINUATION_PATTERN = /\\[ \t]*\r?\n\s*/

/**
 * Returns the package texts of one repository as a model may read them. In a private repository each private host and
 * path gets a placeholder, and a public repository's addresses stay as written. A credential is hidden for both. Every
 * line keeps its line number.
 */
export function toModelPackageTexts(
	packageTexts: PackageText[],
	packageRepository: PackageRepository,
): ModelPackageTexts {
	// everything in a public repository is public already. an unknown visibility counts as private
	const isPublicRepository = packageRepository.visibility === "public"
	const serverPlaceholders = isPublicRepository
		? undefined
		: createServerPlaceholders(packageRepository.githubRepositoryId)

	// replace the settings that name a server first, because a proxy's password and host can look like an ssh address
	const textsWithModelAddresses = packageTexts.map((packageText) =>
		replaceInSettings(packageText, (settingText) =>
			replaceAddresses(
				replaceServerSettings({ ...packageText, packageText: settingText }, serverPlaceholders),
				serverPlaceholders,
			),
		),
	)
	if (!serverPlaceholders) {
		return { modelTexts: textsWithModelAddresses, realNames: new Map() }
	}

	// then replace the hosts without a scheme that any of the texts names in an address
	const modelTexts = packageTexts.map((packageText, i) =>
		replaceInSettings({ ...packageText, packageText: textsWithModelAddresses[i] ?? "" }, (settingText) =>
			replaceKnownHosts(settingText, serverPlaceholders),
		),
	)
	return { modelTexts, realNames: serverPlaceholders.realNames }
}

// replace the servers in the whole text of a package file, or only in the settings that name package servers
function replaceInSettings(
	{ packageText, settingPattern }: PackageText,
	replaceServers: (settingText: string) => string,
): string {
	return settingPattern ? packageText.replace(settingPattern, replaceServers) : replaceServers(packageText)
}

// replace each address of a text
function replaceAddresses(packageText: string, serverPlaceholders?: ServerPlaceholders): string {
	// mask a run of continued lines if one of its addresses crosses a line break
	const textWithoutBrokenAddresses = packageText.replace(CONTINUED_LINES_PATTERN, (continuedLines) =>
		hasBrokenAddress(continuedLines, serverPlaceholders)
			? continuedLines.replace(/[^\r\n]+/g, ADDRESS_MASK)
			: continuedLines,
	)

	// write the text between the addresses as it is
	let modelText = ""
	let copiedLength = 0
	for (const { addressStart, addressEnd, modelAddress } of readModelAddresses(
		textWithoutBrokenAddresses,
		serverPlaceholders,
	)) {
		modelText += textWithoutBrokenAddresses.slice(copiedLength, addressStart) + modelAddress
		copiedLength = addressEnd
	}
	return modelText + textWithoutBrokenAddresses.slice(copiedLength)
}

// check whether an address that a model may not read crosses a line break in a run of continued lines
function hasBrokenAddress(continuedLines: string, serverPlaceholders?: ServerPlaceholders): boolean {
	// join the lines, and keep the offsets at which they meet
	const lineParts = continuedLines.split(LINE_CONTINUATION_PATTERN)
	const joinedLine = lineParts.join("")
	let joinedLength = 0
	const lineEnds = lineParts.map((linePart) => {
		joinedLength += linePart.length
		return joinedLength
	})

	// advance through the addresses and the line ends together, because both rise
	let i = 0
	for (const { addressStart, addressEnd, modelAddress } of readModelAddresses(joinedLine, serverPlaceholders)) {
		while ((lineEnds[i] ?? joinedLength) <= addressStart) {
			i++
		}

		// an address is broken if its line ends before it does. one that a model may read as it is stays
		const isAddressBroken = (lineEnds[i] ?? joinedLength) < addressEnd
		if (isAddressBroken && modelAddress !== joinedLine.slice(addressStart, addressEnd)) {
			return true
		}
	}
	return false
}

// an address's place in a text, and the address as a model may read it
type ModelAddress = { addressStart: number; addressEnd: number; modelAddress: string }

// read each address of a text in its order
function* readModelAddresses(packageText: string, serverPlaceholders?: ServerPlaceholders): Generator<ModelAddress> {
	const addressStartPattern = new RegExp(ADDRESS_START_PATTERN, "gim")
	for (
		let addressStartMatch = addressStartPattern.exec(packageText);
		addressStartMatch;
		addressStartMatch = addressStartPattern.exec(packageText)
	) {
		// read the address up to its plain end, and the text after it that can still belong to its password
		const { 0: addressStartText, index: addressStart } = addressStartMatch
		const addressRestPattern = isPercentEncoded(addressStartText) ? ENCODED_ADDRESS_REST_PATTERN : ADDRESS_REST_PATTERN
		const addressText =
			addressStartText + matchTextAt(addressRestPattern, packageText, addressStart + addressStartText.length)
		const passwordText = readPasswordText(packageText, { addressStart, addressStartText, addressText })
		const modelAddress = toModelAddressText({ addressStartText, addressText, passwordText, serverPlaceholders })

		// mask everything that can belong to the address if the end of its password is unclear
		let addressLength = addressText.length
		if (modelAddress === undefined) {
			const wholeAddress = matchTextAt(WHOLE_ADDRESS_PATTERN, packageText, addressStart)
			addressLength = Math.max(wholeAddress.length, addressLength + passwordText.length)
		}
		const addressEnd = addressStart + addressLength
		yield { addressStart, addressEnd, modelAddress: modelAddress ?? ADDRESS_MASK }

		// search for the next address after this one. an ssh address starts with an empty match
		addressStartPattern.lastIndex = Math.max(addressEnd, addressStart + 1)
	}
}

// an address's place in a text, its start as it is written and the address up to its plain end
type ReadPasswordTextOptions = { addressStart: number; addressStartText: string; addressText: string }

// return the text after an address that can still belong to its password: up to the closing quote, a space outside
// quotes or the next address
function readPasswordText(
	packageText: string,
	{ addressStart, addressStartText, addressText }: ReadPasswordTextOptions,
): string {
	// read a part of the text alone, so many addresses on one line are read in linear time
	const quoteStart = Math.max(0, addressStart - 3)
	const searchedText = packageText.slice(quoteStart, addressStart + addressText.length + PASSWORD_SEARCH_LENGTH)
	const wholeAddress = matchTextAt(WHOLE_ADDRESS_PATTERN, searchedText, addressStart - quoteStart)
	const [passwordText = ""] = wholeAddress.slice(addressText.length).split(NEXT_SCHEME_PATTERN, 1)

	// outside quotes a password can go on after a space. only a text such as user:pass with no slash can start one
	const unescapedAddressRest = unescapeAddress(addressText.slice(addressStartText.length))
	const canHaveSpaces = unescapedAddressRest.includes(":") && !/[/\\]/.test(unescapedAddressRest)
	const passwordEnd = addressStart - quoteStart + addressText.length + passwordText.length
	return canHaveSpaces ? passwordText + matchTextAt(PASSWORD_WORDS_PATTERN, searchedText, passwordEnd) : passwordText
}

// the start of an address as it is written, the whole address, and the text after it that can belong to its password
type ToModelAddressTextOptions = {
	addressStartText: string
	addressText: string
	passwordText: string
	serverPlaceholders?: ServerPlaceholders
}

// return an address as a model may read it, or undefined if the end of its password is unclear
function toModelAddressText(addressTextOptions: ToModelAddressTextOptions): string | undefined {
	const { addressStartText, addressText, passwordText, serverPlaceholders } = addressTextOptions
	const addressParts = readEscapedAddressParts(addressText, addressStartText)
	if (!addressParts || isPasswordUnclear(addressParts, { addressStartText, passwordText })) {
		return undefined
	}

	// keep the address as the file writes it if a model may read each part
	const modelAddress = toModelAddress(addressParts, serverPlaceholders)
	if (modelAddress === undefined) {
		return addressText
	}
	return addressStartText + (isPercentEncoded(addressStartText) ? encodeURIComponent(modelAddress) : modelAddress)
}

// take an address apart after reading the escapes of its file's format
function readEscapedAddressParts(addressText: string, addressStartText: string): AddressParts | undefined {
	// a backslash separates the parts of a network folder. the escaped and the plain form of one folder are one path
	if (addressStartText.startsWith("\\\\")) {
		const folderParts = readAddressParts(addressText)
		return folderParts && { ...folderParts, path: folderParts.path.replaceAll("\\\\", "\\") }
	}
	return readAddressParts(
		isPercentEncoded(addressStartText)
			? addressText.replace(ENCODED_CHARACTER_PATTERN, (_, characterCode: string) => toCharacter(characterCode))
			: unescapeAddress(addressText),
	)
}

// check whether it is unclear where the password of an address ends
function isPasswordUnclear(
	addressParts: AddressParts,
	{ addressStartText, passwordText }: { addressStartText: string; passwordText: string },
): boolean {
	// only the path of an ssh address starts with a colon, and only a file's address has no host
	const { credential: addressCredential, host: addressHost } = addressParts
	const isColonUnclear = addressParts.pathStart === ":" && !!addressStartText && !/ssh|git/i.test(addressStartText)
	if (isColonUnclear || (!addressHost && !/^file/i.test(addressStartText))) {
		return true
	}

	// an at sign after the host can end a password that holds a slash or a space. it does not if an npm scope, a version
	// or a git revision explains it
	const [firstPasswordWord = ""] = passwordText.split(/[\s,]/, 1)
	const textAfterHost = [addressParts.path, addressParts.query, addressParts.fragment].join(" ")
	const hasPassword = !!addressCredential && addressCredential !== "git" && !isVariableReference(addressCredential)
	if (hasPassword || !(addressHost.includes(".") || isPublicHost(addressHost) || isVariableReference(addressHost))) {
		return hasUnexplainedAtSign(`${textAfterHost} ${passwordText}`)
	}

	// a full host name with no port has no password. a port can be the start of one, as in first.last:12/34@host
	return !!addressParts.port && hasUnexplainedAtSign(textAfterHost + firstPasswordWord)
}

function hasUnexplainedAtSign(searchedText: string): boolean {
	return searchedText.replace(EXPLAINED_AT_SIGN_PATTERN, "").includes("@")
}

function isPercentEncoded(addressStartText: string): boolean {
	return /%2f$/i.test(addressStartText)
}

// return the text that a sticky pattern matches at an offset, or an empty text
function matchTextAt(stickyPattern: RegExp, searchedText: string, textOffset: number): string {
	stickyPattern.lastIndex = textOffset
	return stickyPattern.exec(searchedText)?.[0] ?? ""
}

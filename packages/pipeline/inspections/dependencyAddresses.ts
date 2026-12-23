// mask the registry and git dependency addresses in a package file's text, except on its ecosystem's public hosts

// the text that takes a masked address's place
export const ADDRESS_MASK = "[redacted URL]"

// Cargo's public hosts. the last one is the index repository that a lockfile names, a host with a path prefix
export const CARGO_PUBLIC_HOSTS = [
	"crates.io",
	"index.crates.io",
	"static.crates.io",
	"github.com/rust-lang/crates.io-index",
] as const

// the public hosts of a Maven or Gradle build: Maven Central, Google's Maven repository, Gradle's plugin portal and
// distributions, and the two hosts that a Maven file's schema names are on
export const MAVEN_PUBLIC_HOSTS = [
	"repo.maven.apache.org/maven2",
	"repo1.maven.org/maven2",
	"maven.google.com",
	"dl.google.com/android/maven2",
	"dl.google.com/dl/android/maven2",
	"plugins.gradle.org",
	"services.gradle.org/distributions",
	"maven.apache.org",
	"www.w3.org",
] as const

// a url of any scheme with its source prefixes, or an ssh style user@host:path. a colon, a slash and an at sign count
// as TOML's escape for the character too, and a colon and a slash count after a backslash, as a properties file writes
// them. an address starts only where a run of its first characters starts, so a long run is read once
const ADDRESS_PATTERN = toAddressPattern(
	/(?:(?<![a-z0-9+.-])[a-z0-9+.-]+(?:\\?:|\\u(?:0000)?003a)(?:\\?\/|\\u(?:0000)?002f){2}|(?<![\w.-])[\w.-]+(?:@|\\u(?:0000)?0040)[\w.-]+(?:\\?:|\\u(?:0000)?003a))/,
)

// the source prefixes that a package manager writes before a scheme, as in registry+https
const SOURCE_PREFIX_PATTERN = /^(?:[a-z0-9.-]+\+)+/i

// the hosts whose addresses stay
type PublicAddressOptions = {
	// the ecosystem's public hosts in lower case, each a host or a host with a path prefix
	publicHosts: readonly string[]
	// whether a github.com repository address stays, as it does for a public repository
	shouldKeepGitHubAddresses: boolean
}

// a text and the hosts whose addresses stay in it
type MaskDependencyAddressesOptions = PublicAddressOptions & { unmaskedText: string }

/**
 * Masks every address in a text. An http or https address with no credential stays if it is on a public host, or if it
 * names a github.com repository and GitHub addresses stay. A quoted value of several addresses stays only if each of
 * them does. Every line stays, so each line keeps its line number.
 */
export function maskDependencyAddresses({
	unmaskedText,
	...publicAddressOptions
}: MaskDependencyAddressesOptions): string {
	return maskAcrossContinuedLines(unmaskedText, (searchedText) =>
		searchedText.replace(ADDRESS_PATTERN, (matchedText) =>
			// one pair of quotes can hold several addresses, as a pom.xml's schemaLocation does
			matchedText.split(/\s+/).every((dependencyAddress) => isPublicAddress(dependencyAddress, publicAddressOptions))
				? matchedText
				: ADDRESS_MASK,
		),
	)
}

/**
 * Masks a text, and first masks each run of lines that a trailing backslash continues as one joined line. A blank line
 * after the backslash is part of the run, as TOML reads it. A run that holds a masked address keeps its line breaks and
 * shows the mask on each of its lines.
 */
export function maskAcrossContinuedLines(
	unmaskedText: string,
	maskAddresses: (searchedText: string) => string,
): string {
	// keep each original newline so that later evidence still points to its physical line
	const maskedText = unmaskedText.replace(/^(?:[^\r\n]*\\[ \t]*\r?\n(?:[ \t]*\r?\n)*)+[^\r\n]*/gm, (continuedLines) => {
		const joinedLine = continuedLines.replace(/\\[ \t]*\r?\n\s*/g, "")
		return maskAddresses(joinedLine) === joinedLine ? continuedLines : continuedLines.replace(/[^\r\n]+/g, ADDRESS_MASK)
	})
	return maskAddresses(maskedText)
}

/**
 * Returns the pattern of every address that starts as the given pattern does. An address right after a quote runs to
 * the closing quote on its line, because a password can hold any other character. Any other address runs to a space or
 * an angle bracket and ends before the punctuation that closes it.
 */
export function toAddressPattern({ source: addressStart }: RegExp): RegExp {
	const quotedAddress = String.raw`(?<=("""|'''|["']))${addressStart}(?:(?!\1)(?:\\.|[^\\\r\n]))+`
	const bareAddress = addressStart + /[^\s<>]*[^\s<>)\]},;.`\\"']/.source
	return new RegExp(`${quotedAddress}|${bareAddress}`, "gi")
}

// check that an address is an http or https url with no credential on a host whose addresses stay
function isPublicAddress(
	dependencyAddress: string,
	{ publicHosts, shouldKeepGitHubAddresses }: PublicAddressOptions,
): boolean {
	// accept only the characters of a plain path after the scheme, once the backslash before a colon or a slash is gone.
	// a user name, a port, a query, a fragment, an escape and a second address each need another character.
	// ponytail: a commit id and a token look alike, so every query and fragment counts as a credential. a lockfile's
	// pinned git source is masked for a public repository too. accept Cargo's rev, branch and tag keys with a commit
	// fragment if a model needs that source
	const addressUrl = dependencyAddress.replace(SOURCE_PREFIX_PATTERN, "").replace(/\\(?=[:/])/g, "")
	if (!/^https?:\/\/[\w./~%{}+-]+$/i.test(addressUrl) || !URL.canParse(addressUrl)) {
		return false
	}

	// compare the host and path with each public host
	const { host, pathname } = new URL(addressUrl)
	const hostAndPath = host + pathname
	const isOnPublicHost = publicHosts.some(
		(publicHost) => hostAndPath === publicHost || hostAndPath.startsWith(`${publicHost}/`),
	)
	return isOnPublicHost || (shouldKeepGitHubAddresses && host === "github.com" && /^\/[^/]+\/[^/]/.test(pathname))
}

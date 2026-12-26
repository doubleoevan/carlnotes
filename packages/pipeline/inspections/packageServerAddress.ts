// one address of a package server in its parts, and the same parts as a model may read them: a public host stays, a
// private one gets its placeholder, and a credential is hidden
import { findSecretValues } from "./secretValues"
import { HIDDEN_CREDENTIAL, type ServerPlaceholders } from "./serverPlaceholders"

// the text that takes the place of an address that can't be taken apart safely
export const ADDRESS_MASK = "[redacted URL]"

// a reference to a property or an environment variable, as in ${nexus.host}, #{GEM_HOST}, $(NuGetHost), %NEXUS_HOST%
// and $nexusHost. a name after a dollar sign is read as a whole, so a long one is read in linear time
const RUBY_REFERENCE_PATTERN = String.raw`#\{[^{}\s]*\}`
const VARIABLE_REFERENCE_PATTERN = String.raw`\$\{[^{}\s]*\}|${RUBY_REFERENCE_PATTERN}|\$\([^()\s]*\)|%\w+%|\$[a-z_]\w*(?!\w)`

// the parts of an address that starts with a scheme, two slashes, two or four backslashes or its host
const HOST_PATTERN = String.raw`\[[\da-f:.]+\]|(?:${VARIABLE_REFERENCE_PATTERN}|[\p{L}\p{N}._-])*`
const ADDRESS_PARTS_PATTERN = new RegExp(
	String.raw`^(?:(?:[a-z\d+.-]+:)?\/\/|(?:\\\\){1,2})?(?:(?<credential>(?:${RUBY_REFERENCE_PATTERN}|[^/?#\\])*)@)?(?<host>${HOST_PATTERN})(?<port>(?::(?:\d+|${VARIABLE_REFERENCE_PATTERN}))?)(?:(?<pathStart>[/:]|\\{1,2})(?<path>(?:${RUBY_REFERENCE_PATTERN}|[^?#])*))?(?:\?(?<query>(?:${RUBY_REFERENCE_PATTERN}|[^#])*))?(?:#(?<fragment>.*))?$`,
	"iu",
)

// a character as a file can escape it: after a backslash, as TOML's or JSON's escape, or as an XML character reference
const ESCAPED_CHARACTER_PATTERN =
	/\\([:/@?#=&.!-])|\\u(?:0000)?00([2-7][\da-f])|&(?:#(?:x([2-7][\da-f])|(\d{2,3}))|(amp));/gi

// the public registries, and the hosts that a package file's schemas and links name. an address on one of them stays as
// written. each entry is a host or a host with a path prefix. a new ecosystem adds its hosts as one more list
const PUBLIC_LOCATIONS = [
	// npm
	...["registry.npmjs.org", "www.npmjs.com", "registry.yarnpkg.com", "repo.yarnpkg.com", "npm.jsr.io", "jsr.io"],
	...[
		"json.schemastore.org",
		"www.schemastore.org",
		"json-schema.org",
		"nodejs.org",
		"bun.sh",
		"socket.io",
		"engine.io",
	],
	// the pages that an npm lockfile names for a package's funding
	...["opencollective.com", "tidelift.com", "www.patreon.com", "liberapay.com", "paypal.me", "www.paypal.me"],
	...["www.buymeacoffee.com", "ko-fi.com", "github.com/sponsors", "paulmillr.com", "feross.org", "eslint.org"],
	// Python
	...["pypi.org", "pypi.python.org", "files.pythonhosted.org", "test.pypi.org", "test-files.pythonhosted.org"],
	...["download.pytorch.org", "python-poetry.org", "docs.python.org"],
	// Cargo. a lockfile names the index repository
	...["crates.io", "index.crates.io", "static.crates.io", "github.com/rust-lang/crates.io-index", "docs.rs"],
	// Maven and Gradle
	...["repo.maven.apache.org/maven2", "repo1.maven.org/maven2", "maven.apache.org", "ant.apache.org", "www.apache.org"],
	...["maven.google.com", "dl.google.com/android/maven2", "dl.google.com/dl/android/maven2", "www.w3.org"],
	...["plugins.gradle.org", "services.gradle.org", "downloads.gradle.org", "docs.gradle.org", "schema.gradle.org"],
	...["central.sonatype.com", "oss.sonatype.org", "s01.oss.sonatype.org", "jcenter.bintray.com", "jitpack.io"],
	...["repo.spring.io", "packages.confluent.io", "repository.apache.org", "opensource.org"],
	// container images that a build file starts from
	...["docker.io", "mcr.microsoft.com", "gcr.io/distroless", "quay.io", "public.ecr.aws", "registry.k8s.io"],
	// Composer, and the registries of Drupal, WordPress and front-end packages
	...["packagist.org", "repo.packagist.org", "getcomposer.org", "asset-packagist.org", "wpackagist.org"],
	...["packages.drupal.org", "ftp.drupal.org"],
	// NuGet and MSBuild
	...["api.nuget.org", "data.nuget.org", "www.nuget.org", "nuget.org", "licenses.nuget.org"],
	...["schemas.microsoft.com", "learn.microsoft.com", "docs.microsoft.com", "aka.ms", "go.microsoft.com"],
	// RubyGems and Bundler
	...["rubygems.org", "index.rubygems.org", "www.rubygems.org", "bundler.io"],
]

// the public hosts that also serve private projects. in a private repository they keep their name and hide the path
const HOSTS_WITH_PRIVATE_PROJECTS = new Set([
	...["github.com", "www.github.com", "api.github.com", "codeload.github.com", "raw.githubusercontent.com"],
	...["npm.pkg.github.com", "maven.pkg.github.com", "nuget.pkg.github.com", "rubygems.pkg.github.com", "ghcr.io"],
	...["gitlab.com", "bitbucket.org", "gem.coop"],
	...[
		"dev.azure.com",
		"ssh.dev.azure.com",
		"pkgs.dev.azure.com",
		"codeberg.org",
		"packagist.com",
		"repo.packagist.com",
	],
])

const PUBLIC_HOSTS = new Set([
	...HOSTS_WITH_PRIVATE_PROJECTS,
	...PUBLIC_LOCATIONS.map((publicLocation) => publicLocation.split("/", 1)[0]),
])

// the machine that runs the build
const LOCAL_HOST_PATTERN =
	/^(?:(?:[\w-]+\.)*localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\]|host\.docker\.internal)$/i

// a text of references and separators alone. a reference with a default value can hold a real name, so its colon rules
// it out
const VARIABLE_REFERENCES_ONLY_PATTERN = /^(?:[$#]\{[^{}\s:]*\}|\$\([^()\s:]*\)|%\w+%|\$[a-z_]\w*|[./:-])*$/i

// a part of a query or a fragment, and the name of one whose value is a credential
const ADDRESS_PARAMETER_PATTERN = /[^&;]+/g
const CREDENTIAL_NAME_PATTERN =
	/token|secret|pass|pwd|credential|signature|jwt|auth(?!or)|key$|^(?:sig|code|pat|session|access)$/i

// the name of a parameter that says what a dependency is pinned to: a revision, a package or a folder of a git
// repository, or the hash of a file. a commit and a hash can have the length of a token
const PIN_NAME_PATTERN =
	/^(?:rev|revision|ref|branch|tag|commit|version|egg|package|workspace|path|subdirectory|checksum|hash|md5|sha\d+)$/i
const COMMIT_PATTERN = /^[\da-f]{7,128}$/i

// the end of a path that a model has to read to know a dependency: the file of a package, the revision of a git
// repository, or the version of a container image. the slash that ends a path stays too. a dotted name after the at
// sign can be a host, unless it is a version
const PATH_END_PATTERN = new RegExp(
	[
		String.raw`[/\\]$`,
		String.raw`(?:^|[/\\])[^/\\]+\.(?:tgz|tar\.\w+|zip|whl|jar|aar|war|pom|nupkg|dll|crate|gem|phar)$`,
		String.raw`(?<=\.git)@(?!(?!v?\d)[\w-]+\.[a-z])[\w./+~-]+$|[@:](?:v?\d[\w.+-]*|sha256:[\da-f]+)$`,
	].join("|"),
	"i",
)

// a value of the characters of a token that has a token's length. a git commit and a sha256 hash are as long
const TOKEN_CHARACTERS_PATTERN = /^[\w-]{16,}={0,2}$/
const HASH_PATTERN = /^(?:[\da-f]{40}|[\da-f]{64})$/i

// a change from a small letter to a capital one or between a letter and a digit
const CHARACTER_CHANGE_PATTERN = /[a-z](?=[A-Z\d])|[A-Z](?=\d)|\d(?=[a-zA-Z])/g

// the parts of an address after its scheme
export type AddressParts = {
	// the user name and the password before the at sign
	credential?: string
	host: string
	// the port with its colon, or an empty text
	port: string
	// the separator between the host and the path, or an empty text
	pathStart: string
	path: string
	query?: string
	fragment?: string
}

/**
 * Returns an address with each escaped character as itself.
 */
export function unescapeAddress(addressText: string): string {
	return addressText.replace(
		ESCAPED_CHARACTER_PATTERN,
		(_, escapedCharacter?: string, unicodeCode?: string, xmlCode?: string, decimalCode?: string) =>
			// one of the groups holds the character or its code. the last one is an xml file's ampersand
			escapedCharacter ??
			(decimalCode ? String.fromCodePoint(Number(decimalCode)) : toCharacter(unicodeCode ?? xmlCode ?? "26")),
	)
}

/**
 * Returns the character of a hexadecimal code.
 */
export function toCharacter(hexadecimalCode: string): string {
	return String.fromCodePoint(Number.parseInt(hexadecimalCode, 16))
}

/**
 * Returns the parts of an address with no escaped character, or undefined for a text that is no address.
 */
export function readAddressParts(plainAddress: string): AddressParts | undefined {
	const addressGroups = ADDRESS_PARTS_PATTERN.exec(plainAddress)?.groups
	if (!addressGroups) {
		return undefined
	}

	// a part that the address does not have is an empty text, except for the three parts with a sign of their own
	return {
		credential: addressGroups.credential,
		host: addressGroups.host ?? "",
		port: addressGroups.port ?? "",
		pathStart: addressGroups.pathStart ?? "",
		path: addressGroups.path ?? "",
		query: addressGroups.query,
		fragment: addressGroups.fragment,
	}
}

/**
 * Returns an address without its scheme as a model may read it, or undefined if a model may read it as it is. A
 * credential is hidden for every repository. A private host and a private path get their placeholders if the repository
 * has placeholders, which a public one has not.
 */
export function toModelAddress(
	addressParts: AddressParts,
	serverPlaceholders?: ServerPlaceholders,
): string | undefined {
	const modelAddress = toAddressText(toModelAddressParts(addressParts, serverPlaceholders))
	return modelAddress === toAddressText(addressParts) ? undefined : modelAddress
}

/**
 * Checks whether a host written without a scheme is a public one or the build's own machine.
 */
export function isPublicHost(serverHost: string): boolean {
	return PUBLIC_HOSTS.has(serverHost.toLowerCase()) || LOCAL_HOST_PATTERN.test(serverHost)
}

/**
 * Checks whether a text only refers to properties, variables or environment settings.
 */
export function isVariableReference(addressPart: string): boolean {
	return VARIABLE_REFERENCES_ONLY_PATTERN.test(addressPart)
}

// return the parts of an address as a model may read them
function toModelAddressParts(addressParts: AddressParts, serverPlaceholders?: ServerPlaceholders): AddressParts {
	// keep the whole path of a public registry and of the build's own machine
	const { host: addressHost, path: addressPath, query: addressQuery, fragment: addressFragment } = addressParts
	const isPublicPath = LOCAL_HOST_PATTERN.test(addressHost) || isPublicLocation(addressParts)
	const hasPrivateProjects = HOSTS_WITH_PRIVATE_PROJECTS.has(addressHost.toLowerCase())

	// hide a token that a feed's address has as a part of its path. a host with private projects has none there, but it
	// has long ids
	const pathWithoutTokens =
		isPublicPath || hasPrivateProjects ? addressPath : addressPath.replace(/[^/\\]+/g, hideToken)
	const canShowParameters = isPublicPath || !serverPlaceholders
	return {
		...addressParts,
		credential: addressParts.credential && hideCredential(addressParts.credential),
		host:
			!serverPlaceholders || isPublicPath || hasPrivateProjects
				? addressHost
				: toHostPlaceholder(addressHost, serverPlaceholders),
		path:
			!serverPlaceholders || isPublicPath
				? pathWithoutTokens
				: toPathPlaceholder({ ...addressParts, path: pathWithoutTokens }, serverPlaceholders),
		query: addressQuery?.replace(ADDRESS_PARAMETER_PATTERN, (addressParameter) =>
			hideParameter(addressParameter, { canShowParameters }),
		),
		fragment: addressFragment?.replace(ADDRESS_PARAMETER_PATTERN, (addressParameter) =>
			hideParameter(addressParameter, { canShowParameters, isFragmentParameter: true }),
		),
	}
}

// return the parts of an address as one text
function toAddressText(addressParts: AddressParts): string {
	// write each separator only beside the part that it belongs to
	const credentialText = addressParts.credential === undefined ? "" : `${addressParts.credential}@`
	const queryText = addressParts.query === undefined ? "" : `?${addressParts.query}`
	const fragmentText = addressParts.fragment === undefined ? "" : `#${addressParts.fragment}`
	return `${credentialText}${addressParts.host}${addressParts.port}${addressParts.pathStart}${addressParts.path}${queryText}${fragmentText}`
}

// check whether an address is on the list of public registries
function isPublicLocation(addressParts: AddressParts): boolean {
	// another port is another service. accept only the characters of a plain path, so no second address is part of it
	const addressUrl = `https://${addressParts.host}/${addressParts.path}`
	const hasPlainPath = /^[\w./~%{}@+:,=()!$&*-]*$/.test(addressParts.path)
	if (!/^(?::(?:443|80))?$/.test(addressParts.port) || !hasPlainPath || !URL.canParse(addressUrl)) {
		return false
	}

	// compare the location once the url has no .. in it
	const { host: urlHost, pathname: urlPath } = new URL(addressUrl)
	const urlLocation = urlHost + urlPath
	return PUBLIC_LOCATIONS.some(
		(publicLocation) => urlLocation === publicLocation || urlLocation.startsWith(`${publicLocation}/`),
	)
}

// return a host's placeholder, or the host if it only refers to a property
function toHostPlaceholder(serverHost: string, { toServerPlaceholder }: ServerPlaceholders): string {
	return isVariableReference(serverHost) ? serverHost : toServerPlaceholder("private-server", serverHost)
}

// return a path's placeholder, or the path if it only refers to a property. the end that names a package's file or a
// revision stays outside the placeholder
function toPathPlaceholder(addressParts: AddressParts, { toServerPlaceholder }: ServerPlaceholders): string {
	const [pathEnd = ""] = PATH_END_PATTERN.exec(addressParts.path) ?? []
	const folderPath = addressParts.path.slice(0, addressParts.path.length - pathEnd.length)
	if (isVariableReference(folderPath)) {
		return addressParts.path
	}

	// write the backslash of a network folder as its file escapes it
	return toServerPlaceholder("path", folderPath) + pathEnd.replace(/^\\/, () => addressParts.pathStart)
}

// hide a user name and a password. the user name git is no secret, and neither is a reference to a variable
function hideCredential(credentialText: string): string {
	if (credentialText === "git" || isVariableReference(credentialText)) {
		return credentialText
	}

	// show that a password is a reference, because such an address holds no password
	const [userName = ""] = credentialText.split(":", 1)
	const passwordText = credentialText.slice(userName.length + 1)
	return passwordText && isVariableReference(passwordText) ? `${HIDDEN_CREDENTIAL}:${passwordText}` : HIDDEN_CREDENTIAL
}

// hide a parameter's value if it looks like a credential. in a private address, hide each one that pins no dependency
function hideParameter(
	addressParameter: string,
	{ canShowParameters, isFragmentParameter = false }: { canShowParameters: boolean; isFragmentParameter?: boolean },
): string {
	// a fragment with no name is a revision, as in kit.git#v1.2.0
	const parameterValueStart = addressParameter.indexOf("=") + 1
	const parameterName = decodeParameter(addressParameter.slice(0, Math.max(0, parameterValueStart - 1)))
	const parameterValue = decodeParameter(addressParameter.slice(parameterValueStart))
	const isPinParameter = parameterName ? PIN_NAME_PATTERN.test(parameterName) : isFragmentParameter
	if (isPinParameter && COMMIT_PATTERN.test(parameterValue)) {
		return addressParameter
	}

	const isCredential = CREDENTIAL_NAME_PATTERN.test(parameterName) || isTokenShaped(parameterValue)
	return !isCredential && (isPinParameter || canShowParameters)
		? addressParameter
		: addressParameter.slice(0, parameterValueStart) + HIDDEN_CREDENTIAL
}

// return a parameter's name or value with each %xx as its character. a wrong code stays as it is
function decodeParameter(encodedText: string): string {
	return new URLSearchParams(`=${encodedText}`).get("") ?? ""
}

function hideToken(pathPart: string): string {
	return isTokenShaped(pathPart) ? HIDDEN_CREDENTIAL : pathPart
}

// check whether a value looks like a token: a provider's key, or a long run in which letters, digits and capitals
// change about every third character. a name changes about once a word
function isTokenShaped(candidateToken: string): boolean {
	if (candidateToken.length < 16) {
		return false
	}

	// count the places where letters, digits and capitals change
	const characterChangeCount = candidateToken.match(CHARACTER_CHANGE_PATTERN)?.length ?? 0
	const isRandomText =
		TOKEN_CHARACTERS_PATTERN.test(candidateToken) && characterChangeCount >= candidateToken.length / 5
	return (isRandomText && !HASH_PATTERN.test(candidateToken)) || findSecretValues(candidateToken).length > 0
}

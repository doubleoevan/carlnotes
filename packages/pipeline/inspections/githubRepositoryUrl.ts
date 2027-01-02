// a repository url on github.com, parsed and checked against GitHub's rules for an owner and a name
import { type RepositoryName, RepositoryReadError } from "./repositoryReader"

// GitHub's rules for an owner: letters, digits, and single hyphens between them, up to 39 characters
const GITHUB_OWNER_PATTERN = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/
const MAX_GITHUB_OWNER_LENGTH = 39

// GitHub's rules for a repository name: letters, digits, dots, hyphens, and underscores, up to 100 characters
const GITHUB_NAME_PATTERN = /^[A-Za-z0-9._-]{1,100}$/

/**
 * Parses a url on github.com into the repository's owner and name, throwing notGitHubRepositoryUrl for any other url.
 */
export function parseGitHubRepositoryUrl(url: string): RepositoryName {
	// a url that does not parse names no repository
	let parsedUrl: URL
	try {
		parsedUrl = new URL(url.trim())
	} catch {
		throw toNotGitHubRepositoryUrlError(url)
	}

	// accept https on github.com alone, with no port and no credentials
	const isGitHubUrl = parsedUrl.protocol === "https:" && parsedUrl.host === "github.com"
	if (!isGitHubUrl || parsedUrl.username || parsedUrl.password) {
		throw toNotGitHubRepositoryUrlError(url)
	}

	// the first two path segments are the owner and the name. a .git ending and any later segments are dropped
	const [githubOwner = "", githubNameSegment = ""] = parsedUrl.pathname.split("/").filter(Boolean)
	const repositoryName = { githubOwner, githubName: githubNameSegment.replace(/\.git$/, "") }
	if (!isGitHubRepositoryName(repositoryName)) {
		throw toNotGitHubRepositoryUrlError(url)
	}
	return repositoryName
}

/**
 * Returns the owner and the name of the repository that a url on github.com names, in lower case. Returns undefined for
 * any other url.
 */
export function toGitHubRepositoryLabel(repositoryUrl: string): string | undefined {
	try {
		const { githubOwner, githubName } = parseGitHubRepositoryUrl(repositoryUrl)
		return `${githubOwner}/${githubName}`.toLowerCase()
	} catch {
		return undefined
	}
}

/**
 * Returns the web address of a repository whose package lists it with a git prefix, scheme or suffix or with no
 * encryption.
 */
export function toHttpsRepositoryUrl(listedUrl: string): string {
	return listedUrl
		.trim()
		.replace(/^git\+/, "")
		.replace(/^(?:git|http):\/\//, "https://")
		.replace(/\.git$/, "")
}

/**
 * Returns the url of a file's plain text for the url of the file's page on github.com. Returns any other url unchanged.
 */
export function toGitHubRawFileUrl(pageUrl: string): string {
	return pageUrl.replace(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\//, "https://raw.githubusercontent.com/$1/")
}

// the error for a url that names no repository on github.com
function toNotGitHubRepositoryUrlError(url: string): RepositoryReadError {
	return new RepositoryReadError("notGitHubRepositoryUrl", `not a GitHub repository url: ${url}`)
}

/**
 * Checks whether an owner and a name both follow GitHub's naming rules.
 */
export function isGitHubRepositoryName({ githubOwner, githubName }: RepositoryName): boolean {
	const isGitHubOwner = GITHUB_OWNER_PATTERN.test(githubOwner) && githubOwner.length <= MAX_GITHUB_OWNER_LENGTH
	const isGitHubName = GITHUB_NAME_PATTERN.test(githubName) && githubName !== "." && githubName !== ".."
	return isGitHubOwner && isGitHubName
}

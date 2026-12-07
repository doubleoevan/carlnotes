// the GitHub token the repository reader sends. it is granted no permission, so it reads what an anonymous request
// reads, and it is apart from the release sync's token

/**
 * Returns GITHUB_PUBLIC_TOKEN trimmed, or null if it is unset or empty.
 */
export function readGitHubPublicToken(): string | null {
	return Bun.env.GITHUB_PUBLIC_TOKEN?.trim() || null
}

// Canonicalize a public repository without silently dropping credentials, paths or ports.
const swiftCoordinate =
	/^(?:(?:https:\/\/)?github\.com\/)?([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)\/([a-z0-9_.-]{1,104})$/i
export function swiftRepository(input: string): string | undefined {
	const match = swiftCoordinate.exec(input.trim())
	const owner = match?.[1]?.toLowerCase()
	const repository = match?.[2]?.toLowerCase().replace(/\.git$/, "")
	// Reject ambiguous coordinates before building a public URL.
	if (
		!owner ||
		!repository ||
		repository === "." ||
		repository.includes("..") ||
		repository.endsWith(".git") ||
		// Apply the repository length limit after stripping the Git suffix.
		repository.length > 100
	) {
		return
	}
	return "github.com/" + owner + "/" + repository
}

// Disallow branch names, bare revisions, prereleases and ambiguous leading zeroes.
export function swiftVersion(tag: string): string | undefined {
	return /^v?(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/.test(tag) ? tag.replace(/^v/, "") : undefined
}

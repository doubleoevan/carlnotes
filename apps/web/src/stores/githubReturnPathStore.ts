import { readTabValue, removeTabValue, writeTabValue } from "@/lib/tabStorage"

// the tab's storage key for the page that sent the user to GitHub
const GITHUB_RETURN_PATH_KEY = "carlnotes:github-return-path"

/**
 * Keeps the page to come back to once GitHub is connected, for this tab only. GitHub itself opens the Topics page.
 */
export function saveGithubReturnPath(pagePath: string): void {
	writeTabValue(GITHUB_RETURN_PATH_KEY, pagePath)
}

/**
 * Returns the page that the tab kept, or null if the tab kept none, and removes the page so that it opens only once.
 */
export function takeGithubReturnPath(): string | null {
	const pagePath = readTabValue(GITHUB_RETURN_PATH_KEY)
	removeTabValue(GITHUB_RETURN_PATH_KEY)
	return pagePath
}

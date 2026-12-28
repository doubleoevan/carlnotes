// the site's own host and origin in production. this module imports nothing. the app's config loads it under Node,
// which resolves no extensionless relative import

export const SITE_HOST = "carlnotes.com"
export const SITE_URL = `https://${SITE_HOST}`

// the source repository for release notes and public links
export const GITHUB_REPOSITORY = "carlnotes/carlnotes"
export const GITHUB_REPOSITORY_URL = `https://github.com/${GITHUB_REPOSITORY}`

// The legal links and Enterprise plan cards share this hosted page.
export const TRUST_LINK = { label: "Trust", href: "/trust" } as const

/**
 * Returns true for the site's own url: the origin itself, or a path after it.
 */
export function isSiteUrl(href: string): boolean {
	return href === SITE_URL || href.startsWith(`${SITE_URL}/`)
}

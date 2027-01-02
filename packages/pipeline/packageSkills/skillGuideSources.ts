import type { SkillRegistry } from "@carlnotes/contracts/packageSkills"
import { toGitHubRawFileUrl } from "../inspections/githubRepositoryUrl"
import { toLastNamePart } from "../inspections/packageTagNames"
import { toVersionRules } from "../inspections/packageVersions"
import { toMajorVersionPart } from "../majorReleases/findMajorRelease"
import { listReleaseNotesLinks } from "../majorReleases/releaseNotesLinks"
import type { SkillPackageMetadata, SkillReleaseNote } from "./skillPackageReleases"

export type { SkillEvidence } from "@carlnotes/contracts/packageSkills"

// a GitHub repository as npm records it: with its url, or with its owner and name alone, as in "vercel/next.js"
const REPOSITORY_URL_PATTERN =
	/^(?:(?:git\+)?https:\/\/|git:\/\/|git\+ssh:\/\/(?:git@)?)github\.com\/([\w.-]+\/[\w.-]+?)\s*(?:\.git)?$/
const SHORT_REPOSITORY_PATTERN = /^(?:github:)?([\w-]+\/[\w.-]+?)(?:\.git)?$/

// where a page is read, and the release that the page belongs to.
// pageVersion is set if the whole page is about that release
type SkillSourceLocation = { url: string; readUrl: string; version: string; pageVersion?: string; isAdvisory?: boolean }

/**
 * Checks for a package of npm. A record without a registry is one of npm too.
 */
export function isNpmPackage({ registry = "npm" }: { registry?: SkillRegistry }): boolean {
	return registry === "npm"
}

export function stablePackageVersions(packageMetadata: SkillPackageMetadata) {
	if (!isNpmPackage(packageMetadata)) {
		const { isStableVersion, compareVersions } = toVersionRules(packageMetadata.registry ?? "npm")
		return Object.keys(packageMetadata.versions).filter(isStableVersion).sort(compareVersions)
	}
	// Require the npm integrity record before checking a tarball.
	return Object.entries(packageMetadata.versions)
		.filter(
			([v, release]) =>
				/^\d+\.\d+\.\d+$/.test(v) &&
				release.name === packageMetadata.name &&
				release.version === v &&
				release.dist?.integrity?.startsWith("sha512-"),
		)
		.map(([v]) => v)
		.sort((a, b) => Bun.semver.order(a, b))
}

// Bind a monorepo to its package's own directory.
export function packageRepository(packageMetadata: SkillPackageMetadata) {
	const spec = packageMetadata.repository
	const raw = typeof spec === "string" ? spec : spec?.url
	const dir = typeof spec === "object" ? spec.directory : ""
	const repositoryMatch = raw?.match(REPOSITORY_URL_PATTERN) ?? raw?.match(SHORT_REPOSITORY_PATTERN)
	// Require an unambiguous repository and safe directory.
	if (!repositoryMatch || (dir && !dir.split("/").every((folderName) => /^[\w-]+$/.test(folderName)))) {
		return
	}
	return { root: `https://github.com/${repositoryMatch[1]}`, prefix: dir ? `${dir}/` : "" }
}

export function canonicalSourceUrl(raw: string) {
	if (/[%?#\\]|\.{2}|[^\x21-~]/.test(raw)) {
		return
	}
	// Reject noncanonical paths and user information.
	try {
		const url = new URL(raw)
		// Compare the normalized URL before accepting the exact origin.
		if (url.href === raw && url.protocol === "https:" && !url.username && !url.password && !url.port) {
			return url
		}
	} catch {
		return
	}
}

/** Resolve a release path without accepting siblings on the same host. */
export function skillSourceLocation(
	packageMetadata: SkillPackageMetadata,
	raw: string,
): SkillSourceLocation | undefined {
	const url = canonicalSourceUrl(raw)
	if (!url) {
		return
	}
	// Normalize the registered publisher roots.
	const repo = packageRepository(packageMetadata)
	const home = packageMetadata.homepage && canonicalSourceUrl(packageMetadata.homepage.replace(/\/?$/, "/"))
	const stableVersions = stablePackageVersions(packageMetadata)
	const latest = packageMetadata["dist-tags"].latest
	if (!latest || !stableVersions.includes(latest)) {
		return
	}
	// Accept only a pinned document already resolved by the release reader.
	const guide = packageMetadata.guides?.get(raw)
	if (guide && stableVersions.includes(guide.version)) {
		return { url: raw, readUrl: raw, version: guide.version }
	}
	// Prefer links verified by the ecosystem reader, including links to version-specific notes.
	const pageRelease = findPageRelease(packageMetadata, raw)
	if (pageRelease) {
		return { url: raw, readUrl: raw, version: pageRelease.version, pageVersion: pageRelease.version }
	}
	// Bound documentation to the registered prefix and migration pages.
	if (home && home.hostname !== "github.com" && url.href.startsWith(home.href) && isGuidePath(url)) {
		return { url: raw, readUrl: raw, version: latest }
	}
	// Accept only this exact npm record.
	if (
		isNpmPackage(packageMetadata) &&
		url.host === "registry.npmjs.org" &&
		url.pathname === `/${packageMetadata.name}`
	) {
		return { url: raw, readUrl: raw, version: latest }
	}
	// Reject paths outside the verified package root.
	if (!isNpmPackage(packageMetadata) || !repo || !raw.startsWith(`${repo.root}/`)) {
		return
	}
	return skillRepositorySource(packageMetadata, raw, repo, stableVersions, latest)
}

function skillRepositorySource(
	packageMetadata: SkillPackageMetadata,
	raw: string,
	repo: { root: string; prefix: string },
	stableVersions: string[],
	latest: string,
): SkillSourceLocation | undefined {
	const tail = raw.slice(repo.root.length + 1)
	if (!repo.prefix && /^security\/advisories\/GHSA-[\w-]+$/.test(tail)) {
		return { url: raw, readUrl: raw, version: latest, isAdvisory: true }
	}
	// Resolve a public release or immutable file at this package's exact git head.
	for (const version of stableVersions.toReversed()) {
		const sha = packageMetadata.versions[version]?.gitHead
		if (!repo.prefix && [`releases/tag/v${version.replace(/^v/, "")}`, `releases/tag/${version}`].includes(tail)) {
			return { url: raw, readUrl: raw, version }
		}
		if (!sha || !/^[a-f\d]{40}$/.test(sha)) {
			continue
		}
		// Resolve the package guide at its own release commit.
		const path = `blob/${sha}/${repo.prefix}`
		if (
			!tail.startsWith(path) ||
			!/^(?:docs\/)?(?:CHANGELOG|MIGRATION|UPGRADING|UPGRADE)(?:-v?\d+)?\.mdx?$/i.test(tail.slice(path.length))
		) {
			continue
		}
		// Read immutable repository bytes from the raw content origin.
		return {
			url: raw,
			version,
			readUrl: toGitHubRawFileUrl(raw),
		}
	}
}

/**
 * Lists the addresses of the links in a page. An unclosed link ends at the next tag, so that a hostile page can't slow
 * the search.
 */
export function listAnchorAddresses(pageHtml: string): string[] {
	return [...pageHtml.matchAll(/<a\s[^<>]*?\bhref=["']([^"'<>]+)["']/gi)].map(([, anchorAddress = ""]) => anchorAddress)
}

// Select only links within the registry's documentation prefix, even when the page names a different base.
export function linkedSkillGuides(packageMetadata: SkillPackageMetadata, html: string, base?: URL) {
	const home = packageMetadata.homepage && canonicalSourceUrl(packageMetadata.homepage.replace(/\/?$/, "/"))
	if (!home || home.hostname === "github.com") {
		return []
	}
	const links = new Set<string>()
	// Keep discovery bounded even on a long reference site.
	for (const anchorAddress of listAnchorAddresses(html)) {
		if (anchorAddress.length > 600 || !URL.canParse(anchorAddress, base ?? home)) {
			continue
		}
		// Remove fragment identifiers before comparing canonical paths.
		const guideUrl = new URL(anchorAddress, base ?? home)
		guideUrl.hash = ""
		if (!guideUrl.href.startsWith(home.href) || !isGuidePath(guideUrl)) {
			continue
		}
		// Stop after twelve distinct guide pages.
		links.add(guideUrl.href)
		if (links.size >= 12) {
			break
		}
	}
	return [...links]
}

function isGuidePath(url: URL) {
	return /\/(?:migration|migrating|migrate|changelog|upgrad(?:e|ing)|releases?|advisories)(?:[./-]|$)/i.test(
		url.pathname,
	)
}

export function packageGuideUrls(packageMetadata: SkillPackageMetadata, downloaded: string[] = []) {
	const repo = packageRepository(packageMetadata)
	const stableVersions = stablePackageVersions(packageMetadata)
	const majors = new Set(
		[...Object.values(packageMetadata["dist-tags"]), ...downloaded]
			.filter((version) => stableVersions.includes(version))
			.map((version) => version.split(".")[0]),
	)
	const guideUrls: string[] = []
	for (const major of majors) {
		const version = stableVersions.findLast((v) => v.startsWith(`${major}.`) && packageMetadata.versions[v]?.gitHead)
		const sha = version && packageMetadata.versions[version]?.gitHead
		// Check known upgrade guide locations in this package directory.
		if (repo && sha) {
			for (const file of ["docs/MIGRATION.md", "MIGRATION.md", "CHANGELOG.md"]) {
				guideUrls.push(`${repo.root}/blob/${sha}/${repo.prefix}${file}`)
			}
		}
		// Consider the named documentation site separately.
		if (packageMetadata.homepage) {
			guideUrls.push(`${packageMetadata.homepage.replace(/\/$/, "")}/v${major?.replace(/^v/, "")}/changelog`)
		}
	}
	return [...new Set(guideUrls)]
}

/**
 * Lists the addresses of the pages that a release links and that are about its major version. Such an address names the
 * package and that major version, as in react-19-upgrade-guide.
 */
export function listLinkedPageUrls(packageName: string, { version, text }: SkillReleaseNote): string[] {
	const linkedUrls = new Set(listReleaseNotesLinks(text).map((url) => url.replace(/#.*$/, "")))
	return [...linkedUrls].filter((url) => isPageOfRelease({ url, packageName, version }))
}

// find the release whose own page has this address, or the first release that links the page
function findPageRelease(packageMetadata: SkillPackageMetadata, url: string): SkillReleaseNote | undefined {
	const { name: packageName, releaseNotes = [], registry } = packageMetadata
	const { compareVersions } = toVersionRules(registry)
	const stableVersions = new Set(stablePackageVersions(packageMetadata))
	const stableReleaseNotes = releaseNotes.filter(({ version }) => stableVersions.has(version))

	// look for the release whose own page has the address
	const releaseNoteOfPage = stableReleaseNotes.find((releaseNote) => releaseNote.url === url)
	if (releaseNoteOfPage) {
		return releaseNoteOfPage
	}

	// compare the address first, because the notes of all releases together can have 15 MB
	return stableReleaseNotes
		.filter(({ version }) => isPageOfRelease({ url, packageName, version }))
		.toSorted((firstReleaseNote, secondReleaseNote) =>
			compareVersions(firstReleaseNote.version, secondReleaseNote.version),
		)
		.find((releaseNote) => listLinkedPageUrls(packageName, releaseNote).includes(url))
}

// a page's address, and the package and the version of the release that links the page
type IsPageOfReleaseOptions = { url: string; packageName: string; version: string }

/**
 * Checks whether the address of a page outside GitHub names a package and the major version of a release.
 */
export function isPageOfRelease({ url, packageName, version }: IsPageOfReleaseOptions): boolean {
	const canonicalPageUrl = canonicalSourceUrl(url)
	const majorVersionPattern = toMajorVersionPart(version)?.replace(".", "[-_.]")
	if (!canonicalPageUrl || !majorVersionPattern || canonicalPageUrl.hostname === "github.com") {
		return false
	}
	return new RegExp(`${toPackageNamePattern(packageName)}[-_.]?v?${majorVersionPattern}(?!\\d)`, "i").test(
		canonicalPageUrl.pathname,
	)
}

/**
 * Returns a pattern for the last part of a package's name. A hyphen, an underscore, a period or a space can stand
 * between its words.
 */
export function toPackageNamePattern(packageName: string): string {
	const packageNameWords = toLastNamePart(packageName).match(/[a-z\d]+/gi) ?? []
	return `(?<![a-z\\d])${packageNameWords.join("[-_. ]?")}`
}

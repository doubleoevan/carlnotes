import type { SkillEvidence } from "@carlnotes/contracts/packageSkills"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { fetchPublicUrl, readBoundedBody } from "@carlnotes/server/publicFetch"
import { toVersionRules } from "../inspections/packageVersions"
import { releaseGuideSections } from "./skillGuideSections"
import type { SkillPackageMetadata } from "./skillPackageReleases"
import { swiftGuideDeclarations, swiftGuideReader } from "./swiftGuideDeclarations"

export type { SkillEvidence } from "@carlnotes/contracts/packageSkills"

export function stablePackageVersions(packageMetadata: SkillPackageMetadata) {
	if (packageMetadata.registry && packageMetadata.registry !== "npm") {
		const { isStableVersion, compareVersions } = toVersionRules(packageMetadata.registry)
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
	const match = raw?.match(
		/^(?:(?:git\+)?https:\/\/|git:\/\/|git\+ssh:\/\/(?:git@)?)github\.com\/([\w.-]+\/[\w.-]+?)\s*(?:\.git)?$/,
	)
	// Require an unambiguous repository and safe directory.
	if (!match || (dir && !dir.split("/").every((p) => /^[\w-]+$/.test(p)))) {
		return
	}
	return { root: `https://github.com/${match[1]}`, prefix: dir ? `${dir}/` : "" }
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
export function skillSourceLocation(packageMetadata: SkillPackageMetadata, raw: string) {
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
		return { url: raw, read: raw, version: guide.version }
	}
	// Prefer links verified by the ecosystem reader, including links to version-specific notes.
	const release = packageMetadata.notes?.find((note) => note.url === raw && stableVersions.includes(note.version))
	if (release) {
		return { url: raw, read: raw, version: release.version }
	}
	// Bound documentation to the registered prefix and migration pages.
	if (home && home.hostname !== "github.com" && url.href.startsWith(home.href) && isGuidePath(url)) {
		return { url: raw, read: raw, version: latest }
	}
	// Accept only this exact npm record.
	if (
		(!packageMetadata.registry || packageMetadata.registry === "npm") &&
		url.host === "registry.npmjs.org" &&
		url.pathname === `/${packageMetadata.name}`
	) {
		return { url: raw, read: raw, version: latest }
	}
	// Reject paths outside the verified package root.
	if ((packageMetadata.registry && packageMetadata.registry !== "npm") || !repo || !raw.startsWith(`${repo.root}/`)) {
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
) {
	const tail = raw.slice(repo.root.length + 1)
	if (!repo.prefix && /^security\/advisories\/GHSA-[\w-]+$/.test(tail)) {
		return { url: raw, read: raw, version: latest, advisory: true }
	}
	// Resolve a public release or immutable file at this package's exact git head.
	for (const version of stableVersions.toReversed()) {
		const sha = packageMetadata.versions[version]?.gitHead
		if (!repo.prefix && [`releases/tag/v${version.replace(/^v/, "")}`, `releases/tag/${version}`].includes(tail)) {
			return { url: raw, read: raw, version: version }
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
			version: version,
			read: raw.replace("github.com", "raw.githubusercontent.com").replace("/blob/", "/"),
		}
	}
}

// Select only links within the registry's documentation prefix, even when the page names a different base.
export function linkedSkillGuides(packageMetadata: SkillPackageMetadata, html: string, base?: URL) {
	const home = packageMetadata.homepage && canonicalSourceUrl(packageMetadata.homepage.replace(/\/?$/, "/"))
	if (!home || home.hostname === "github.com") {
		return []
	}
	const links = new Set<string>()
	const anchors = html.matchAll(/<a\s[^>]*?\bhref=["']([^"'<>]+)["']/gi)
	// Keep discovery bounded even on a long reference site.
	for (const [_, href] of anchors) {
		if (!href || href.length > 600 || !URL.canParse(href, base ?? home)) {
			continue
		}
		// Remove fragment identifiers before comparing canonical paths.
		const link = new URL(href, base ?? home)
		link.hash = ""
		if (!link.href.startsWith(home.href) || !isGuidePath(link)) {
			continue
		}
		// Stop after twelve distinct guide pages.
		links.add(link.href)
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
	const versionRank = new Map(stableVersions.map((version, index) => [version, index]))
	const sortedNotes = packageMetadata.notes?.toSorted(
		(a, b) => (versionRank.get(b.version) ?? 0) - (versionRank.get(a.version) ?? 0),
	)
	const urls: string[] = [...new Set(sortedNotes?.map((note) => note.url))].slice(0, 24)
	for (const major of majors) {
		const version = stableVersions.findLast((v) => v.startsWith(`${major}.`) && packageMetadata.versions[v]?.gitHead)
		const sha = version && packageMetadata.versions[version]?.gitHead
		// Check known upgrade guide locations in this package directory.
		if (repo && sha) {
			for (const file of ["docs/MIGRATION.md", "MIGRATION.md", "CHANGELOG.md"]) {
				urls.push(`${repo.root}/blob/${sha}/${repo.prefix}${file}`)
			}
		}
		// Consider the named documentation site separately.
		if (packageMetadata.homepage) {
			urls.push(`${packageMetadata.homepage.replace(/\/$/, "")}/v${major?.replace(/^v/, "")}/changelog`)
		}
	}
	return [...new Set(urls)]
}

/** Refetch verified bytes, ignoring all redirect targets and Finding summaries. */
export async function readSkillEvidence(
	packageMetadata: SkillPackageMetadata,
	raw: string,
	signal: AbortSignal,
): Promise<SkillEvidence[]> {
	const sections = await readGuideSections(packageMetadata, raw, signal)
	if (packageMetadata.registry !== "swift") {
		return sections
	}
	// Preserve the original excerpt if a release tree or declaration is unavailable.
	const reader = swiftGuideReader(signal)
	return runWithConcurrency(sections, 2, async (section) => {
		try {
			return await swiftGuideDeclarations(packageMetadata, section, signal, reader)
		} catch {
			// Propagate cancellation before falling back to the original guide.
			signal.throwIfAborted()
			return section
		}
	})
}

async function readGuideSections(
	packageMetadata: SkillPackageMetadata,
	raw: string,
	signal: AbortSignal,
): Promise<SkillEvidence[]> {
	const location = skillSourceLocation(packageMetadata, raw)
	if (!location) {
		return []
	}
	// Reuse the file fetched by the repository reader, without fetching HTML from GitHub.
	const guide = packageMetadata.guides?.get(raw)
	if (guide) {
		const versions = stablePackageVersions(packageMetadata)
		return releaseGuideSections(
			{
				registry: packageMetadata.registry ?? "npm",
				name: packageMetadata.name,
				version: guide.version,
				versions,
				url: raw,
			},
			guide.text,
		)
	}
	// Use the Inspection reader's verified release text without following embedded URLs.
	const notes = packageMetadata.notes?.filter(
		(note) => note.url === raw && Object.hasOwn(packageMetadata.versions, note.version),
	)
	if (notes?.length) {
		const versions = stablePackageVersions(packageMetadata)
		return notes.flatMap((note) =>
			splitSkillGuide(`## ${note.version}\n${note.text}`).map((text) => ({
				name: packageMetadata.name,
				registry: packageMetadata.registry,
				version: note.version,
				versions,
				url: raw,
				text,
			})),
		)
	}
	const response = await fetchPublicUrl(location.read, {
		redirect: "manual",
		signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
	})
	if (!response.ok) {
		return []
	}
	// Exclude scripts and navigation before slicing the document.
	const body = await readBoundedBody({ response, label: "package guide", maxBytes: 1000000 })
	const text = response.headers.get("content-type")?.includes("text/html")
		? body
				.replace(/<(script|style|nav)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
				.replace(
					/<h([23])\b[^>]*>([\s\S]*?)<\/h\1>/gi,
					(_, level, title) => `\n${"#".repeat(Number(level))} ${title}\n`,
				)
				.replace(/<[^>]+>/g, " ")
				.replace(/\s{3,}/g, "\n")
		: body
	// Require explicit package scope for advisories.
	if (location.advisory && !text.split(/\s+/).includes(packageMetadata.name)) {
		return []
	}
	const versions = stablePackageVersions(packageMetadata)
	if (!location.advisory) {
		const grouped = releaseGuideSections(
			{
				registry: packageMetadata.registry ?? "npm",
				name: packageMetadata.name,
				url: raw,
				version: location.version,
				versions,
			},
			text,
		)
		if (grouped.length) {
			return grouped
		}
	}
	// Preserve the release heading on every excerpt and keep independent changes together.
	return splitSkillGuide(text)
		.filter((section) => section.trim().length >= 40)
		.map((section) => ({
			registry: packageMetadata.registry ?? "npm",
			name: packageMetadata.name,
			url: raw,
			version: location.version,
			versions,
			text: section,
		}))
}

export function splitSkillGuide(text: string) {
	let release = ""
	let section = ""
	const sections: string[] = []
	// Keep the current release and the latest change heading together.
	for (const part of text.split(/(?=^#{2,3} [^\n]+)/m)) {
		if (part.startsWith("## ")) {
			release = part.split("\n")[0]!.slice(0, 180)
			section = ""
		} else if (part.startsWith("### ")) {
			section = part.split("\n")[0]!.slice(0, 180)
		}
		// Bound each excerpt before serializing it for the model.
		for (const chunk of part.match(/[\s\S]{1,3000}/gu) ?? []) {
			if (chunk.trim().length >= 40) {
				// Restore headings omitted by a chunk boundary.
				const headings = [release, section].filter((value) => value && !chunk.startsWith(value))
				sections.push([...headings, chunk].join("\n"))
			}
		}
	}
	return sections
}

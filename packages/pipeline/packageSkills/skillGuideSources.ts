import { fetchPublicUrl, readBoundedBody } from "@carlnotes/server/publicFetch"
import type { SkillPackage } from "./npmSkillPackage"

export type SkillEvidence = { name: string; url: string; text: string; version: string; versions: string[] }

export function stablePackageVersions(meta: SkillPackage) {
	return Object.entries(meta.versions)
		.filter(
			([v, release]) =>
				/^\d+\.\d+\.\d+$/.test(v) &&
				release.name === meta.name &&
				release.version === v &&
				release.dist?.integrity?.startsWith("sha512-"),
		)
		.map(([v]) => v)
		.sort((a, b) => Bun.semver.order(a, b))
}

// Bind a monorepo to its package's own directory.
function packageRepository(meta: SkillPackage) {
	const spec = meta.repository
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

function canonicalSourceUrl(raw: string) {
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
export function skillSourceLocation(meta: SkillPackage, raw: string) {
	const url = canonicalSourceUrl(raw)
	if (!url) {
		return
	}
	// Normalize the registered publisher roots.
	const repo = packageRepository(meta)
	const home = meta.homepage && canonicalSourceUrl(meta.homepage.replace(/\/?$/, "/"))
	const pins = stablePackageVersions(meta)
	const latest = meta["dist-tags"].latest
	if (!latest || !pins.includes(latest)) {
		return
	}
	// Bound documentation to the registered prefix and migration pages.
	if (home && home.hostname !== "github.com" && url.href.startsWith(home.href) && isGuidePath(url)) {
		return { url: raw, read: raw, version: latest }
	}
	// Accept only this exact npm record.
	if (url.host === "registry.npmjs.org" && url.pathname === `/${meta.name}`) {
		return { url: raw, read: raw, version: latest }
	}
	if (!repo || !raw.startsWith(`${repo.root}/`)) {
		return
	}
	return skillRepositorySource(meta, raw, repo, pins, latest)
}

function skillRepositorySource(
	meta: SkillPackage,
	raw: string,
	repo: { root: string; prefix: string },
	pins: string[],
	latest: string,
) {
	const tail = raw.slice(repo.root.length + 1)
	if (!repo.prefix && /^security\/advisories\/GHSA-[\w-]+$/.test(tail)) {
		return { url: raw, read: raw, version: latest, advisory: true }
	}
	// Resolve a public release or immutable file at this package's exact git head.
	for (const pin of pins.toReversed()) {
		const sha = meta.versions[pin]?.gitHead
		if (!repo.prefix && [`releases/tag/v${pin}`, `releases/tag/${pin}`].includes(tail)) {
			return { url: raw, read: raw, version: pin }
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
			version: pin,
			read: raw.replace("github.com", "raw.githubusercontent.com").replace("/blob/", "/"),
		}
	}
}

// Select only links within the registry's documentation prefix, even when the page names a different base.
export function linkedSkillGuides(meta: SkillPackage, html: string) {
	const home = meta.homepage && canonicalSourceUrl(meta.homepage.replace(/\/?$/, "/"))
	if (!home || home.hostname === "github.com") {
		return []
	}
	const links = new Set<string>()
	const anchors = html.matchAll(/<a\s[^>]*?\bhref=["']([^"'<>]+)["']/gi)
	// Keep discovery bounded even on a long reference site.
	for (const [_, href] of anchors) {
		if (!href || href.length > 600 || !URL.canParse(href, home)) {
			continue
		}
		// Remove fragment identifiers before comparing canonical paths.
		const link = new URL(href, home)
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
	return /\/(?:migration|migrating|changelog|upgrad(?:e|ing)|releases?|advisories)(?:[./-]|$)/i.test(url.pathname)
}

// Inspect only the registered documentation home and do not follow redirects.
export async function discoverSkillGuides(meta: SkillPackage, downloaded: string[], signal: AbortSignal) {
	const fallback = packageGuideUrls(meta, downloaded)
	const home = meta.homepage && canonicalSourceUrl(meta.homepage.replace(/\/?$/, "/"))
	if (!home || home.hostname === "github.com") {
		return fallback
	}
	try {
		const response = await fetchPublicUrl(home.href, {
			redirect: "manual",
			signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
		})
		if (!response.ok) {
			return fallback
		}
		// Parse only the bounded public HTML response.
		const page = await readBoundedBody({ response, label: "package documentation", maxBytes: 1000000 })
		return [...new Set([...linkedSkillGuides(meta, page), ...fallback])]
	} catch {
		signal.throwIfAborted()
		return fallback
	}
}

export function packageGuideUrls(meta: SkillPackage, downloaded: string[] = []) {
	const repo = packageRepository(meta)
	const pins = stablePackageVersions(meta)
	const majors = new Set(
		[...Object.values(meta["dist-tags"]), ...downloaded]
			.filter((pin) => pins.includes(pin))
			.map((pin) => pin.split(".")[0]),
	)
	const urls: string[] = []
	for (const major of majors) {
		const pin = pins.findLast((v) => v.startsWith(`${major}.`) && meta.versions[v]?.gitHead)
		const sha = pin && meta.versions[pin]?.gitHead
		// Check known upgrade guide locations in this package directory.
		if (repo && sha) {
			for (const file of ["docs/MIGRATION.md", "MIGRATION.md", "CHANGELOG.md"]) {
				urls.push(`${repo.root}/blob/${sha}/${repo.prefix}${file}`)
			}
		}
		// Consider the named documentation site separately.
		if (meta.homepage) {
			urls.push(`${meta.homepage.replace(/\/$/, "")}/v${major}/changelog`)
		}
	}
	return [...new Set(urls)]
}

/** Refetch verified bytes, ignoring all redirect targets and Finding summaries. */
export async function readSkillEvidence(
	meta: SkillPackage,
	raw: string,
	signal: AbortSignal,
): Promise<SkillEvidence[]> {
	const location = skillSourceLocation(meta, raw)
	if (!location) {
		return []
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
	if (location.advisory && !text.split(/\s+/).includes(meta.name)) {
		return []
	}
	const versions = stablePackageVersions(meta)
	// Preserve the release heading on every excerpt and keep independent changes together.
	return splitSkillGuide(text)
		.filter((section) => section.trim().length >= 40)
		.map((section) => ({ name: meta.name, url: raw, version: location.version, versions, text: section }))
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

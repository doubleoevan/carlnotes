import { fetchPublicUrl, readBoundedBody } from "@carlnotes/server/publicFetch"
import { createGitHubRepositoryReader } from "../inspections/githubRepositoryReader"
import { readReleasePages } from "../inspections/packageUpstreamEvidence"
import type { RepositoryMetadata, RepositoryReader } from "../inspections/repositoryReader"
import {
	canonicalSourceUrl,
	linkedSkillGuides,
	packageGuideUrls,
	packageRepository,
	skillSourceLocation,
	stablePackageVersions,
} from "./skillGuideSources"
import type { SkillPackageMetadata } from "./skillPackageReleases"

function packageGuidePath(path: string, prefix: string, major: string) {
	if (!path.startsWith(prefix)) {
		return false
	}
	const file = path.slice(prefix.length)
	// Allow only named upgrade documents under the designated package root.
	if (
		!/^(?:docs\/)?(?:CHANGELOG|MIGRAT(?:ION|E)|UPGRAD(?:E|ING))(?:-guide|-v?\d+|-to-v?\d+|-v?\d+-to-v?\d+)?\.mdx?$/i.test(
			file,
		)
	) {
		return false
	}
	const target = file.match(/(?:-|to-)v?(\d+)\.mdx?$/i)?.[1]
	return !target || target === major
}

// Keep discovered records local to this registry read, outside the shared npm cache.
function recordGuide(meta: SkillPackageMetadata, url: string, version: string, text: string) {
	if (!text.trim() || text.length > 1_000_000 || !canonicalSourceUrl(url)) {
		return
	}
	meta.guides ??= new Map()
	meta.guides.set(url, { version, text })
}

async function repositoryGuides(meta: SkillPackageMetadata, reader: RepositoryReader) {
	const repo = packageRepository(meta)
	const latest = meta["dist-tags"].latest
	if (!repo || !latest) {
		return
	}
	// Read only repositories reported as public by GitHub.
	const repository = await reader.readRepository(repo.root)
	if (repository.visibility !== "public") {
		return
	}
	// Follow only repository renames resolved by the GitHub reader.
	const root = `https://github.com/${repository.githubOwner}/${repository.githubName}`
	// Bind Swift guides to the same owner as the public package and its exact release.
	if (
		meta.registry === "swift" &&
		(root.toLowerCase() !== repo.root.toLowerCase() || !meta.versions[latest]?.gitHead)
	) {
		return
	}
	// Match the project directory to the package's release.
	const { prefix } = repo
	const label = meta.name
		.replace(/\/v\d+$/, "")
		.split("/")
		.at(-1)!
	// Require a package match before selecting the release commit.
	if (!prefix && repository.githubName.toLowerCase() !== label.toLowerCase()) {
		return
	}
	const sha = meta.versions[latest]?.gitHead ?? (await reader.readDefaultBranchCommit(repository))
	if (!/^[a-f\d]{40}$/.test(sha)) {
		return
	}
	// Try the official release list when no document exists.
	await readRepositoryDocuments({ reader, repository, meta, sha, prefix, latest, root })
	if (!meta.guides?.size) {
		await readGuideReleases(meta, reader, repository, root, prefix)
	}
}

async function readRepositoryDocuments({
	reader,
	repository,
	meta,
	sha,
	prefix,
	latest,
	root,
}: {
	reader: RepositoryReader
	repository: RepositoryMetadata
	meta: SkillPackageMetadata
	sha: string
	prefix: string
	latest: string
	root: string
}) {
	// Read only bounded Markdown blobs in this package's directory.
	const major = latest.replace(/^v/, "").split(".")[0]!
	const tree = await reader.listTree(repository, sha)
	// Select only the guide for this package and major.
	const files = tree
		.filter((item) => item.size <= 1_000_000 && packageGuidePath(item.path, prefix, major))
		.map((item) => item.path)
	// Request the selected paths at an immutable commit.
	if (files.length) {
		const contents = await reader.readFiles(repository, sha, files.slice(0, 8))
		// Verify the returned path independently of the lookup.
		for (const [path, text] of contents) {
			if (files.includes(path)) {
				recordGuide(meta, `${root}/blob/${sha}/${path}`, latest, text)
			}
		}
	}
}

async function readGuideReleases(
	meta: SkillPackageMetadata,
	reader: RepositoryReader,
	repository: RepositoryMetadata,
	root: string,
	prefix: string,
) {
	// Prefer a published release for the package when the repository has no migration document.
	const stable = new Set(stablePackageVersions(meta))
	const releases = await readReleasePages(reader, repository)
	for (const release of releases) {
		const tag = release.tagName
		const qualified = tag.startsWith(`${meta.name}@`)
		if (!release.publishedAt || (!qualified && prefix)) {
			continue
		}
		// Require the stable version to exist in this exact registry.
		const version = (qualified ? tag.slice(meta.name.length + 1) : tag).replace(/^v/, "")
		if (!stable.has(version) || !/^\d+\.\d+\.\d+$/.test(version)) {
			continue
		}
		// Include stable breaking releases even for packages still at major zero.
		if (!isUpgradeRelease(version, release.body)) {
			continue
		}
		// Bound the number of releases kept for one guide.
		recordGuide(meta, `${root}/releases/tag/${tag}`, version, `## ${version}\n${release.body}`)
		if ((meta.guides?.size ?? 0) >= 24) {
			break
		}
	}
}

async function readGuideIndex(url: URL, signal: AbortSignal) {
	const response = await fetchPublicUrl(url.href, {
		redirect: "manual",
		signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
	})
	if (!response.ok) {
		return ""
	}
	return readBoundedBody({ response, label: "package documentation", maxBytes: 1_000_000 })
}

// Follow at most one package-specific documentation index below the verified home.
async function documentationGuides(meta: SkillPackageMetadata, signal: AbortSignal) {
	const home = meta.homepage && canonicalSourceUrl(meta.homepage.replace(/\/?$/, "/"))
	if (!home || home.hostname === "github.com") {
		return []
	}
	// Use the registered home as the base for relative links.
	const html = await readGuideIndex(home, signal)
	const links = linkedSkillGuides(meta, html)
	const artifact = meta.name.split(":").at(-1)!.split("-").at(-1)!
	if (!/^[a-z][\w-]+$/i.test(artifact)) {
		return links
	}
	// Bind a subproject to the package coordinate and an actual link on the home page.
	const index = new URL(`${artifact}/`, home)
	const anchors = html.matchAll(/<a\s[^>]*?\bhref=["']([^"'<>]+)["']/gi)
	if (
		!Array.from(anchors).some(([, href]) => href && URL.canParse(href, home) && new URL(href, home).href === index.href)
	) {
		return links
	}
	// Read only the verified subproject index.
	const page = await readGuideIndex(index, signal)
	links.push(...linkedSkillGuides(meta, page, index))
	// Some Maven documentation indexes link the release directory rather than its migration page.
	if (meta.registry === "maven") {
		const latest = meta["dist-tags"].latest
		const target = stablePackageVersions(meta).find((v) => v.split(".")[0] === latest?.split(".")[0])
		// Construct the release directory from a published version.
		if (target && /^\d+\.\d+\.\d+$/.test(target)) {
			links.push(new URL(`${target.replaceAll(".", "_")}/MIGRATE.html`, index).href)
		}
	}
	return links
}

function futureGuide(url: string, major?: string) {
	const match = new URL(url).pathname.match(/(?:upgrade-v|\/v)(\d+)(?:\/changelog|$)/i)
	return !!match && !!major && Number(match[1]) > Number(major)
}

export async function discoverSkillGuides(
	meta: SkillPackageMetadata,
	downloaded: string[],
	signal: AbortSignal,
	topicLinks: string[] = [],
	reader: RepositoryReader = createGitHubRepositoryReader({
		fetchUrl: (url, init) =>
			fetchPublicUrl(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(14000)]) }),
	}),
) {
	const [, docs] = await Promise.all([
		repositoryGuides(meta, reader).catch(() => signal.throwIfAborted()),
		documentationGuides(meta, signal).catch(() => {
			signal.throwIfAborted()
			return []
		}),
	])
	signal.throwIfAborted()
	// Never request a Topic link until it matches the authoritative registry record.
	const topic = topicLinks.filter((link) => skillSourceLocation(meta, link)).slice(0, 12)
	const found = [...new Set([...topic, ...docs, ...(meta.guides?.keys() ?? [])])].filter((url) =>
		skillSourceLocation(meta, url),
	)
	// Prefer versioned guides. An unpublished future guide cannot displace verified releases.
	const latest = meta["dist-tags"].latest?.replace(/^v/, "").split(".")[0]
	const specific = found.filter(
		(url) => /\/(?:migrat|upgrad|v\d+\/changelog)/i.test(new URL(url).pathname) && !futureGuide(url, latest),
	)
	const releases = found.filter(
		(url) => url.includes("/releases/tag/") && url.split("/").at(-1)?.replace(/^v/, "").startsWith(`${latest}.`),
	)
	const preferred = specific.length
		? [...topic, ...specific]
		: [...topic, ...releases, ...found.filter((u) => !u.includes("/releases/tag/") && !futureGuide(u, latest))]
	// Fall back to the registered notes when discovery found no guides.
	if (preferred.length) {
		return [...new Set(preferred)]
	}
	return packageGuideUrls(meta, downloaded)
}

// Recheck an immutable link after the default branch advances. Require the same repository and file.
export function isSkillGuideCurrent(meta: SkillPackageMetadata, source: string) {
	if (skillSourceLocation(meta, source)) {
		return true
	}
	const match = canonicalSourceUrl(source)?.href.match(
		/^(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/blob\/)[a-f\d]{40}(\/.+)$/,
	)
	if (!match) {
		return false
	}
	return [...(meta.guides?.keys() ?? [])].some(
		(url) => url.startsWith(match[1]!) && url.endsWith(match[2]!) && url.length === source.length,
	)
}

function isUpgradeRelease(version: string, body: string) {
	return version.endsWith(".0.0") || /\b(?:breaking|migrat\w*|upgrade|removed)\b/i.test(body)
}

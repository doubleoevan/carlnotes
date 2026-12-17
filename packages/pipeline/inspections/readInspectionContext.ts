// an Inspection's context, read before its finding pass: the latest three releases through the repository reader, with
// no Exa call, and at most three pages that code picks, read through Exa's contents endpoint. the pages are the
// repository's homepage, and the docs and changelog links that its README names on the homepage's domain or in the
// repository's own GitHub path. the model picks no url. a failed read is reported and left out, and what Exa charged is
// returned for the activity to charge to the Inspection
import { toHostWithoutWww } from "@carlnotes/contracts/seo"
import { fenceUntrusted } from "@carlnotes/models/prompts/write"
import { retryOperation } from "@carlnotes/server/inspectionRetry"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { readExaContents } from "../exaClient"
import type { RepositoryName, RepositoryReader } from "./repositoryReader"

// how many releases are read, the most characters a release or a page keeps, and how long a page read may take
const CONTEXT_RELEASE_COUNT = 3
const MAX_CONTEXT_CHARACTERS = 8000
const CONTEXT_PAGE_TIMEOUT_MS = 30_000

// the README's usual paths. a missing one is left out of the read
const README_PATHS = ["README.md", "readme.md", "README.rst", "README"]

// a link's url or its text that names a docs page, and one that names a changelog
const DOCS_LINK_PATTERN = /\b(docs?|documentation|guide|manual)\b/i
const CHANGELOG_LINK_PATTERN = /\b(change[-_ ]?log|changes|history|release[-_ ]?notes)\b/i

// a markdown link, its text and its url, and a bare url
const MARKDOWN_LINK_PATTERN = /\[([^[\]]{0,512})\]\((https?:\/\/[^)\s]{1,2048})\)/g
const BARE_URL_PATTERN = /https?:\/\/[^\s)<>"'\]]+/g

// a context page: the url a context read asks for, and its text
export type ContextPage = { url: string; text: string }

// an Inspection's context: each release's text, each page, and what Exa charged for the pages
export type InspectionContext = { releases: string[]; pages: ContextPage[]; costDollars: number }

// a reader of the context pages: Exa's contents endpoint, or a fixture's pages in the evaluation
type ContextPageReader = (url: string) => Promise<{ text: string; costDollars: number }>

// what a context read reads: the repository at its pinned commit, its GitHub id for the homepage, and the pages' reader
export type InspectionContextOptions = {
	reader: RepositoryReader
	repository: RepositoryName & { githubRepositoryId: number }
	commitSha: string
	onGap?: () => void
	readContextPage?: ContextPageReader
}

/**
 * Reads an Inspection's context. A failed read of the releases, the repository, the README, or a page is reported and
 * left out, so the context is never required and this never throws an error.
 */
export async function readInspectionContext({
	reader,
	repository,
	commitSha,
	readContextPage = readExaContextPage,
	onGap,
}: InspectionContextOptions): Promise<InspectionContext> {
	// the releases, and the urls that the homepage and the README name, read side by side
	const [releases, contextUrls] = await Promise.all([
		reportReadFailure(() => readReleaseTexts(reader, repository), [], onGap),
		reportReadFailure(() => readContextUrls({ reader, repository, commitSha, onGap }), [], onGap),
	])

	// each page on its own, so one failed page leaves the others
	const pageReads = await Promise.all(
		contextUrls.map((url) =>
			reportReadFailure(
				async () => ({
					url,
					...(await retryOperation({ boundary: "context", operation: "page", run: () => readContextPage(url) })),
				}),
				null,
				onGap,
			),
		),
	)

	// the pages that were read, each trimmed, and what their reads cost
	const readPages = pageReads.filter((pageRead) => pageRead !== null)
	const pages = readPages.map(({ url, text }) => ({ url, text: text.slice(0, MAX_CONTEXT_CHARACTERS) }))
	const costDollars = readPages.reduce((sum, pageRead) => sum + pageRead.costDollars, 0)
	return { releases, pages, costDollars }
}

/**
 * Returns the context as prompt text, each release and each page fenced as untrusted data under the pass's nonce.
 */
export function toInspectionContextText(context: InspectionContext, nonce: string): string {
	// a heading over each part, and a line that says a part is empty
	const releaseTexts = context.releases.map((release) => fenceUntrusted(release, nonce))
	const pageTexts = context.pages.map(
		({ url, text }) => `${fenceUntrusted(url, nonce)}\n${fenceUntrusted(text, nonce)}`,
	)
	return [
		"Releases, newest first:",
		...(releaseTexts.length ? releaseTexts : ["none"]),
		"Pages:",
		...(pageTexts.length ? pageTexts : ["none"]),
	].join("\n\n")
}

/**
 * Returns at most three urls: the homepage, then the README's first docs link and first changelog link that sit on
 * the homepage's domain or in the repository's own GitHub path.
 */
export function toContextUrls({
	homepage,
	readmeText,
	repository,
}: {
	homepage: string | null
	readmeText: string
	repository: RepositoryName
}): string[] {
	// the homepage, if it is a web url
	const homepageUrl = homepage && toWebUrl(homepage)
	const contextUrls = homepageUrl ? [homepageUrl.href] : []
	const isAllowedUrl = (url: URL): boolean =>
		isOnHomepageDomain(url, homepageUrl || null) || isInRepositoryPath(url, repository)

	// the first allowed docs link and the first allowed changelog link
	const readmeLinks = toReadmeLinks(readmeText.slice(0, 256_000))
	for (const linkPattern of [DOCS_LINK_PATTERN, CHANGELOG_LINK_PATTERN]) {
		const link = readmeLinks.find(
			({ url, text }) =>
				isAllowedUrl(url) && !contextUrls.includes(url.href) && linkPattern.test(`${text} ${url.pathname}`),
		)
		if (link) {
			contextUrls.push(link.url.href)
		}
	}
	return contextUrls
}

// one page's text through Exa's contents endpoint. a page Exa returns no text for is a failed read
async function readExaContextPage(url: string): Promise<{ text: string; costDollars: number }> {
	const exaContents = await readExaContents({
		urls: [url],
		maxCharacters: MAX_CONTEXT_CHARACTERS,
		timeoutMs: CONTEXT_PAGE_TIMEOUT_MS,
	})
	const text = exaContents.results?.[0]?.text
	if (!text) {
		throw new Error("exa returned no text for a context page")
	}
	return { text, costDollars: exaContents.costDollars?.total ?? 0 }
}

// the latest releases, each as its tag, its name, its date, and its body, trimmed
async function readReleaseTexts(reader: RepositoryReader, repository: RepositoryName): Promise<string[]> {
	const releases = await reader.readReleases(repository, CONTEXT_RELEASE_COUNT)
	return releases.map(({ tagName, name, publishedAt, body }) =>
		[[tagName, name, publishedAt].filter(Boolean).join(" · "), body].join("\n\n").slice(0, MAX_CONTEXT_CHARACTERS),
	)
}

// the homepage from the repository's metadata and the README at the commit, then the urls they name
async function readContextUrls({
	reader,
	repository,
	commitSha,
	onGap,
}: Omit<InspectionContextOptions, "readContextPage">): Promise<string[]> {
	// keep the homepage and the repository’s own README links independent
	const [metadata, readmeFiles] = await Promise.all([
		reportReadFailure(() => reader.readRepositoryById(repository.githubRepositoryId), null, onGap),
		reportReadFailure(() => reader.readFiles(repository, commitSha, README_PATHS), new Map<string, string>(), onGap),
	])
	const readmeText = README_PATHS.map((path) => readmeFiles.get(path)).find((text) => text !== undefined) ?? ""
	return toContextUrls({ homepage: metadata?.homepage ?? null, readmeText, repository })
}

// every link in a README with its text, markdown links first, each a web url
function toReadmeLinks(readmeText: string): { url: URL; text: string }[] {
	// markdown links keep their text, and a bare url has none
	const markdownLinks = [...readmeText.matchAll(MARKDOWN_LINK_PATTERN)].map(([, text, url]) => ({ url, text }))
	const bareLinks = [...readmeText.matchAll(BARE_URL_PATTERN)].map(([url]) => ({ url, text: "" }))

	// the links that parse as web urls
	return [...markdownLinks, ...bareLinks].flatMap(({ url, text }) => {
		const webUrl = url ? toWebUrl(url) : null
		return webUrl ? [{ url: webUrl, text: text ?? "" }] : []
	})
}

// a url as http or https, or null for anything else
function toWebUrl(value: string): URL | null {
	if (value.length > 2048) {
		return null
	}
	// parse the url and reject embedded credentials
	const url = URL.parse(value)
	if (url && (url.username || url.password || url.href.length > 2048)) {
		return null
	}
	return url && (url.protocol === "https:" || url.protocol === "http:") ? url : null
}

// whether a url is on the homepage's host or one of its subdomains
function isOnHomepageDomain(url: URL, homepageUrl: URL | null): boolean {
	if (!homepageUrl) {
		return false
	}
	const homepageHost = toHostWithoutWww(homepageUrl.href)
	const host = toHostWithoutWww(url.href)
	return host === homepageHost || host.endsWith(`.${homepageHost}`)
}

// whether a url is in the repository's own path on github.com
function isInRepositoryPath(url: URL, { githubOwner, githubName }: RepositoryName): boolean {
	const repositoryPath = `/${githubOwner}/${githubName}`.toLowerCase()
	const path = url.pathname.toLowerCase()
	return url.hostname === "github.com" && (path === repositoryPath || path.startsWith(`${repositoryPath}/`))
}

// a read whose failure is reported by its error's name, because the message may quote a page's url or a README link,
// and returns the fallback, so the Inspection goes on without it
async function reportReadFailure<ReadResult>(
	read: () => Promise<ReadResult>,
	fallback: ReadResult,
	onGap?: () => void,
): Promise<ReadResult> {
	try {
		return await read()
	} catch (error) {
		// report a missing dependency without discarding its siblings.
		onGap?.()
		reportErrorName(error, "inspection", { read: "context" })
		return fallback
	}
}

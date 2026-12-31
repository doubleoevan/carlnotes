// collects the guide sections of one job from the package's registry, GitHub and its documentation pages.
// collectSkillEvidenceChild.ts runs it in a process of its own, which its parent stops at a time limit
import { readGitHubPublicToken } from "@carlnotes/server/githubPublicSettings"
import { throwIfTransientResponse } from "@carlnotes/server/inspectionRetry"
import { fetchPublicUrl } from "@carlnotes/server/publicFetch"
import { createGitHubRepositoryReader } from "../inspections/githubRepositoryReader"
import type { RepositoryReader } from "../inspections/repositoryReader"
import { hasNamedRelease, isReleasePage } from "./hasNamedRelease"
import { discoverSkillGuides } from "./skillGuideDiscovery"
import { readSkillEvidence, type SkillEvidence } from "./skillGuideSources"
import { downloadedPackageVersions, readSkillPackage, type SkillPackageMetadata } from "./skillPackageReleases"

// a guide job reads its package's official guides. the urls of the Topic's Sources are only hints for finding them
type GuideEvidenceRequest = {
	kind: "guide"
	packageName: string
	topicSourceUrls: string[]
	isGitHubRequired: boolean
}

// what a job's collection starts from. a Scan's job reads the links of the Findings that its Scan kept
export type SkillEvidenceRequest =
	| GuideEvidenceRequest
	| { kind: "scan"; packageName: string; scanFindingUrls: string[] }

// the guide sections that a job can read, and what could not be found when they were collected
export type SkillJobEvidence = { guideSections: SkillEvidence[]; gaps: string[] }

/**
 * Collects the guide sections that a job can read, which are the ones that name their release. Throws an error if the
 * registry's record of the package could not be read, or if GitHub could not be read and the job requires it.
 */
export async function collectSkillEvidence(skillEvidenceRequest: SkillEvidenceRequest): Promise<SkillJobEvidence> {
	// read the registry's record of the package. the signal never aborts, because the time limit stops the whole process
	const gaps: string[] = []
	const { signal } = new AbortController()
	const packageMetadata = await readSkillPackage(skillEvidenceRequest.packageName, signal)

	// choose the links of the Scan's public Findings, or the package's official guides
	const evidenceUrls =
		skillEvidenceRequest.kind === "scan"
			? skillEvidenceRequest.scanFindingUrls
			: await discoverGuideUrls({ guideEvidenceRequest: skillEvidenceRequest, packageMetadata, gaps, signal })

	// read each guide once. a guide that cannot be read is a gap, and nothing unverified takes its place. most links of a
	// Scan lead to no guide, so only a read that throws an error is a gap there
	const guideSections: SkillEvidence[] = []
	let hasReleasePage = false
	for (const evidenceUrl of new Set(evidenceUrls)) {
		const readSections = await readSkillEvidence(packageMetadata, evidenceUrl, signal).catch(() => undefined)
		if (!readSections || (skillEvidenceRequest.kind === "guide" && !readSections.length)) {
			gaps.push(`Missing guide ${gaps.length + 1}`)
		}

		// drop the null characters and mend an emoji that a cut split in half, because Postgres refuses both
		const pageSections = (readSections ?? []).map((readSection) => ({
			...readSection,
			text: readSection.text.replaceAll("\u0000", "").toWellFormed(),
		}))

		// leave out a section that names no release, so that nobody pays for entries that are all refused
		guideSections.push(...pageSections.filter(hasNamedRelease))
		hasReleasePage ||= isReleasePage(pageSections)
	}

	// a page among the Topic's Sources takes the place of the package's changelog in the discovery. read the changelog too
	// if no page names its releases
	if (skillEvidenceRequest.kind === "guide" && skillEvidenceRequest.topicSourceUrls.length && !hasReleasePage) {
		const changelogEvidence = await collectSkillEvidence({ ...skillEvidenceRequest, topicSourceUrls: [] })
		guideSections.push(...changelogEvidence.guideSections)
		gaps.push(...changelogEvidence.gaps)
	}
	return { guideSections, gaps }
}

// a guide job's request, its package's registry record, the gaps found so far, and the signal of the reads
type DiscoverGuideUrlsOptions = {
	guideEvidenceRequest: GuideEvidenceRequest
	packageMetadata: SkillPackageMetadata
	gaps: string[]
	signal: AbortSignal
}

// find the package's official guides. the discovery leaves out a guide that GitHub did not send, so a rate limit looks
// like a package with no guide and would end the job for good. such a collection fails instead if GitHub is required
async function discoverGuideUrls({
	guideEvidenceRequest,
	packageMetadata,
	gaps,
	signal,
}: DiscoverGuideUrlsOptions): Promise<string[]> {
	// read the versions that npm users downloaded last week. without them, the record's own tags choose the versions
	const isNpmPackage = (packageMetadata.registry ?? "npm") === "npm"
	const downloadedVersions = isNpmPackage
		? await downloadedPackageVersions(guideEvidenceRequest.packageName, signal).catch(() => {
				gaps.push("Weekly npm usage unavailable")
				return []
			})
		: []

	// keep each GitHub url whose request failed
	const failedGitHubUrls = new Set<string>()
	const guideUrls = await discoverSkillGuides(
		packageMetadata,
		downloadedVersions,
		signal,
		guideEvidenceRequest.topicSourceUrls,
		createGuideRepositoryReader(failedGitHubUrls),
	)

	// the reader sends no request without a token
	const canReadGitHub = failedGitHubUrls.size === 0 && readGitHubPublicToken() !== null
	if (!canReadGitHub && guideEvidenceRequest.isGitHubRequired) {
		throw new Error("the package's guides could not be read from GitHub")
	}
	return guideUrls
}

// create the discovery's own GitHub reader, which also keeps each url whose last request failed: a rate limit, a refused
// token, a server error or a lost connection
function createGuideRepositoryReader(failedGitHubUrls: Set<string>): RepositoryReader {
	return createGitHubRepositoryReader({
		fetchUrl: async (url, init) => {
			failedGitHubUrls.add(url)
			const githubResponse = await fetchPublicUrl(url, { ...init, signal: AbortSignal.timeout(14_000) })
			await throwIfTransientResponse("github", githubResponse)

			// a refused token and a rate limit that names no time to wait throw no error here
			if (githubResponse.status !== 401 && githubResponse.status !== 403) {
				failedGitHubUrls.delete(url)
			}
			return githubResponse
		},
	})
}

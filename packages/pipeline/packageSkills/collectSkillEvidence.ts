// collects the guide sections of one job from the package's registry, GitHub and its documentation pages.
// collectSkillEvidenceChild.ts runs it in a process of its own, which its parent stops at a time limit
import { readGitHubPublicToken } from "@carlnotes/server/githubPublicSettings"
import { throwIfTransientResponse } from "@carlnotes/server/inspectionRetry"
import { fetchPublicUrl } from "@carlnotes/server/publicFetch"
import { createGitHubRepositoryReader } from "../inspections/githubRepositoryReader"
import type { RepositoryReader } from "../inspections/repositoryReader"
import { findSectionRelease } from "./findSectionRelease"
import { type GuidePage, readGuidePage, readReleasePage } from "./readGuidePage"
import { discoverSkillGuides } from "./skillGuideDiscovery"
import { isUpgradePage, orderGuideSections } from "./skillGuideSections"
import { isNpmPackage, listLinkedPageUrls, packageRepository, type SkillEvidence } from "./skillGuideSources"
import {
	downloadedPackageVersions,
	readSkillPackage,
	type SkillPackageMetadata,
	type SkillReleaseNote,
	toReleasePageUrl,
} from "./skillPackageReleases"
import { listGuideReleaseNotes, readNpmReleaseNotes } from "./skillReleaseNotes"

// the most release pages that one job reads. a page that tells of no change does not count
const MAX_RELEASE_PAGES_PER_JOB = 24
// the most announcements that one release page leads to, and the most that one job reads
const MAX_ANNOUNCEMENTS_PER_RELEASE = 3
const MAX_ANNOUNCEMENTS_PER_JOB = 12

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
export type SkillJobEvidence = { guideSections: SkillEvidence[]; evidenceGaps: string[] }

// the package whose pages a job reads, the sections of the pages read so far and the releases that these pages explain
type GuidePageCollection = {
	packageMetadata: SkillPackageMetadata
	guideSections: SkillEvidence[]
	explainedVersions: Set<string>
	evidenceGaps: string[]
	signal: AbortSignal
}

/**
 * Collects the guide sections that a job can read. A section that names no release is left out. Throws an error if the
 * registry's record of the package could not be read, or if GitHub could not be read and the job requires it.
 */
export async function collectSkillEvidence(skillEvidenceRequest: SkillEvidenceRequest): Promise<SkillJobEvidence> {
	// read the registry's record of the package. the signal never aborts, because the time limit stops the whole process
	const evidenceGaps: string[] = []
	const { signal } = new AbortController()
	const packageMetadata = await readSkillPackage(skillEvidenceRequest.packageName, signal)

	// choose the links of the Scan's public Findings, or the package's official guides
	const isGuideJob = skillEvidenceRequest.kind === "guide"
	const guidePageUrls = isGuideJob
		? await discoverGuideUrls({ guideEvidenceRequest: skillEvidenceRequest, packageMetadata, evidenceGaps, signal })
		: await listScanFindingPageUrls({
				scanFindingUrls: skillEvidenceRequest.scanFindingUrls,
				packageMetadata,
				evidenceGaps,
			})

	// read each page once
	const guideSections: SkillEvidence[] = []
	const guidePageCollection = {
		packageMetadata,
		guideSections,
		explainedVersions: new Set<string>(),
		evidenceGaps,
		signal,
	}
	for (const guidePageUrl of new Set(guidePageUrls)) {
		await collectGuidePage(guidePageCollection, guidePageUrl)
	}

	// complete the guides with the release pages
	if (isGuideJob) {
		await collectGuideReleasePages(guidePageCollection)
	}
	return { guideSections: orderGuideSections(guideSections), evidenceGaps }
}

// read a page and add its sections
async function collectGuidePage(guidePageCollection: GuidePageCollection, guidePageUrl: string): Promise<void> {
	const { packageMetadata, evidenceGaps, signal } = guidePageCollection
	const guidePage = await readGuidePage({ packageMetadata, url: guidePageUrl, signal }).catch(() => undefined)

	// record a gap if the page could not be read
	if (guidePage) {
		addGuideSections(guidePageCollection, guidePage)
	} else {
		evidenceGaps.push(`Missing guide ${evidenceGaps.length + 1}`)
	}
}

// add the sections of a page that name their release.
// an upgrade page adds every such section, and any other page adds only the releases that no earlier page explains
function addGuideSections(guidePageCollection: GuidePageCollection, guidePage: GuidePage): void {
	const { packageMetadata, guideSections, explainedVersions } = guidePageCollection
	const guideSectionsToAdd = guidePage.guideSections.flatMap((guideSection) => {
		const sectionRelease = findSectionRelease(guideSection)
		const shouldAddSection =
			sectionRelease && (isUpgradePage(guideSection.url) || !explainedVersions.has(sectionRelease))

		// name the peer packages that this release declares, because a check can install a peer package
		const peerPackages = Object.keys(packageMetadata.versions[sectionRelease ?? ""]?.peerDependencies ?? {})
		return shouldAddSection ? [{ ...guideSection, ...(peerPackages.length ? { peerPackages } : {}) }] : []
	})

	// drop the null characters and mend an emoji that a cut split in half, because Postgres refuses both
	for (const guideSectionToAdd of guideSectionsToAdd) {
		guideSections.push({ ...guideSectionToAdd, text: guideSectionToAdd.text.replaceAll("\u0000", "").toWellFormed() })
	}
	for (const explainedVersion of guidePage.explainedVersions) {
		explainedVersions.add(explainedVersion)
	}
}

// add the release pages of the newest major version, except for a release that an earlier page explains.
// a page that tells of no change is no gap
async function collectGuideReleasePages(guidePageCollection: GuidePageCollection): Promise<void> {
	const { packageMetadata, guideSections, explainedVersions, signal } = guidePageCollection
	const requestedAnnouncementUrls = new Set<string>()
	let releasePageCount = 0

	// stop at the limit, and skip a release that a page has explained
	for (const releaseNote of listGuideReleaseNotes(packageMetadata)) {
		if (releasePageCount === MAX_RELEASE_PAGES_PER_JOB) {
			return
		}
		if (explainedVersions.has(releaseNote.version)) {
			continue
		}

		// read the release page
		const earlierSectionCount = guideSections.length
		const releasePage = await readReleasePage({ packageMetadata, releaseNote, signal })
		addGuideSections(guidePageCollection, releasePage)

		// read the announcements that the release links if its own page tells of no change
		const announcementUrls = releasePage.guideSections.length ? [] : listAnnouncementUrls(packageMetadata, releaseNote)
		for (const announcementUrl of announcementUrls) {
			// read each announcement once, because every patch release can link the announcement of its major version
			if (
				!requestedAnnouncementUrls.has(announcementUrl) &&
				requestedAnnouncementUrls.size < MAX_ANNOUNCEMENTS_PER_JOB
			) {
				requestedAnnouncementUrls.add(announcementUrl)
				await collectGuidePage(guidePageCollection, announcementUrl)
			}
		}

		// count the releases that gave a section
		releasePageCount += guideSections.length > earlierSectionCount ? 1 : 0
	}
}

// list the announcements that a release links. a page about an upgrade was read with the guides
function listAnnouncementUrls({ name: packageName }: SkillPackageMetadata, releaseNote: SkillReleaseNote): string[] {
	const linkedPageUrls = listLinkedPageUrls(packageName, releaseNote)
	return linkedPageUrls.filter((linkedPageUrl) => !isUpgradePage(linkedPageUrl)).slice(0, MAX_ANNOUNCEMENTS_PER_RELEASE)
}

type ListScanFindingPageUrlsOptions = {
	scanFindingUrls: string[]
	packageMetadata: SkillPackageMetadata
	evidenceGaps: string[]
}

// list the links of a Scan's Findings. npm names no release pages, so GitHub says which links belong to the package
async function listScanFindingPageUrls({
	scanFindingUrls,
	packageMetadata,
	evidenceGaps,
}: ListScanFindingPageUrlsOptions): Promise<string[]> {
	const scanFindingPageUrls = scanFindingUrls.map(toReleasePageUrl)
	const repositoryUrl = packageRepository(packageMetadata)?.root
	const hasReleasePage = scanFindingPageUrls.some((scanFindingPageUrl) =>
		scanFindingPageUrl.startsWith(`${repositoryUrl}/releases/tag/`),
	)
	if (!isNpmPackage(packageMetadata) || !repositoryUrl || !hasReleasePage) {
		return scanFindingPageUrls
	}

	// add the package's release pages to its record. a request that GitHub refuses leaves some release pages out
	const failedGitHubUrls = new Set<string>()
	const repositoryReader = createGuideRepositoryReader(failedGitHubUrls)
	try {
		const githubRepository = await repositoryReader.readRepository(repositoryUrl)
		packageMetadata.releaseNotes = await readNpmReleaseNotes({ packageMetadata, repositoryReader, githubRepository })
	} catch {
		failedGitHubUrls.add(repositoryUrl)
	}

	// record the gap that a refused request leaves
	if (failedGitHubUrls.size > 0) {
		evidenceGaps.push("GitHub releases unavailable")
	}
	return scanFindingPageUrls
}

// a guide job's request, its package's registry record, the gaps found so far, and the signal of the reads
type DiscoverGuideUrlsOptions = {
	guideEvidenceRequest: GuideEvidenceRequest
	packageMetadata: SkillPackageMetadata
	evidenceGaps: string[]
	signal: AbortSignal
}

// find the package's official guides. the discovery leaves out a guide that GitHub did not send, so a rate limit looks
// like a package with no guide and would end the job for good. such a collection fails instead if GitHub is required
async function discoverGuideUrls({
	guideEvidenceRequest,
	packageMetadata,
	evidenceGaps,
	signal,
}: DiscoverGuideUrlsOptions): Promise<string[]> {
	// read the versions that npm users downloaded last week. without them, the record's own tags choose the versions
	const downloadedVersions = isNpmPackage(packageMetadata)
		? await downloadedPackageVersions(guideEvidenceRequest.packageName, signal).catch(() => {
				evidenceGaps.push("Weekly npm usage unavailable")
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

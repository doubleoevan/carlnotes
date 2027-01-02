// the list of Open Source Releases in the review. code chose its pages and their order, so the review only writes a
// note for each page that takes a place

import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import { db } from "@carlnotes/db"
import { findings, resources } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { and, eq, inArray } from "drizzle-orm"
import type { PackageRelease, ResourceDiscovery } from "../ingest/ingester"
import { toMajorVersionPart } from "../majorReleases/findMajorRelease"
import type { Resource } from "./filter"
import { loadTopicFindings, type TopicFindingRow } from "./maxTopicFindings"

// a page that the Source chose, whether it needs a note, and whether the Topic has a Finding about an earlier major
// version at its address
type ListedPage = {
	resource: Resource & Required<Pick<Resource, "packageRelease">>
	shouldReviewPage: boolean
	hasOutdatedFinding: boolean
}

/** The pages that the Source chose, the best first, and how many places they can take. */
export type ReleasePageList = { listedPages: ListedPage[]; maxTopicFindings: number }

/** Whether the review kept each page that it finished, by url. A page whose review failed is missing. */
type IsPageKeptByUrl = ReadonlyMap<string, boolean>

type LoadReleasePageListOptions = {
	topicId: string
	discoveredResources: ResourceDiscovery[]
	topicContextHash: string
}

/**
 * Returns the list of a Topic whose Findings are chosen by code, or null for any other Topic. The Findings that the
 * Topic already has about these versions get their new score first, so no page is reviewed for its score.
 */
export async function loadReleasePageList({
	topicId,
	discoveredResources,
	topicContextHash,
}: LoadReleasePageListOptions): Promise<ReleasePageList | null> {
	// the model chooses the Findings of every other Topic
	const [topicRow] = await db.select({ topicKind: topics.topicKind }).from(topics).where(eq(topics.id, topicId))
	const topicFindings = toTopicKindDefinition(topicRow).areFindingsChosenByCode
		? await loadTopicFindings(topicId)
		: null
	if (!topicFindings) {
		return null
	}

	// a link from a comment is about no package, so it is not on the list
	const packageReleaseByUrl = new Map<string, PackageRelease>()
	for (const { url, packageRelease } of discoveredResources) {
		if (packageRelease) {
			packageReleaseByUrl.set(url, packageRelease)
		}
	}

	// pair each page with the Finding that the Topic has at its address
	const findingRowByUrl = new Map(topicFindings.findingRows.map((findingRow) => [findingRow.url, findingRow]))

	// load the Resource of each page
	const resourceRows = await db
		.select()
		.from(resources)
		.where(inArray(resources.url, [...packageReleaseByUrl.keys()]))

	// add the package and the Finding to each Resource
	const listedPages = resourceRows
		.flatMap((resourceRow) => {
			const packageRelease = packageReleaseByUrl.get(resourceRow.url)
			const findingRow = findingRowByUrl.get(resourceRow.url)
			return packageRelease ? [toListedPage({ resourceRow, packageRelease, findingRow, topicContextHash })] : []
		})
		// the best page comes first
		.toSorted(
			(firstListedPage, secondListedPage) =>
				secondListedPage.resource.packageRelease.relevanceScore -
				firstListedPage.resource.packageRelease.relevanceScore,
		)

	// store the package too, because another package of the release can be the most used now
	const updateFinding = ({ resource: { id, packageRelease } }: ListedPage): Promise<unknown> => {
		const { packageKey, packageVersion, relevanceScore } = packageRelease
		return db
			.update(findings)
			.set({ packageKey, packageVersion, relevanceScore })
			.where(and(eq(findings.topicId, topicId), eq(findings.resourceId, id)))
	}

	// a Finding about the major version before keeps its version and score here, because its note is about that version
	await Promise.all(listedPages.filter(({ resource }) => resource.packageRelease.hasFinding).map(updateFinding))
	return { listedPages, maxTopicFindings: topicFindings.maxTopicFindings }
}

/**
 * Returns the pages of the list that need a note, the best first, with the spare pages for the place of a dropped page.
 * Returns nothing if only spare pages need a note, so a week without a new version costs no model call.
 */
export function toResourcesToReview(releasePageList: ReleasePageList): Resource[] {
	const waitingResources = releasePageList.listedPages
		.filter(({ shouldReviewPage }) => shouldReviewPage)
		.map(({ resource }) => resource)
	return toNextResources({ releasePageList, waitingResources, isPageKeptByUrl: new Map() }).length > 0
		? waitingResources
		: []
}

type ToNextResourcesOptions = {
	releasePageList: ReleasePageList | null
	waitingResources: Resource[]
	isPageKeptByUrl: IsPageKeptByUrl
}

/**
 * Returns the waiting pages that take a place now. A page that the review dropped gives its place to the next page.
 * Returns every waiting page without a list.
 */
export function toNextResources({
	releasePageList,
	waitingResources,
	isPageKeptByUrl,
}: ToNextResourcesOptions): Resource[] {
	if (!releasePageList) {
		return waitingResources
	}

	// fill the places with the pages that have a note or wait for a note, the best first
	const waitingResourceIds = new Set(waitingResources.map(({ id }) => id))
	const pagesWithPlace = releasePageList.listedPages
		.filter(
			(listedPage) => waitingResourceIds.has(listedPage.resource.id) || hasFindingNote(listedPage, isPageKeptByUrl),
		)
		.slice(0, releasePageList.maxTopicFindings)
	return pagesWithPlace.map(({ resource }) => resource).filter(({ id }) => waitingResourceIds.has(id))
}

/**
 * Returns the urls of the pages whose Findings can stay. Returns undefined without a list and for a list without such
 * pages, so a failed Source never empties the Topic.
 */
export function toListedPageUrls(
	releasePageList: ReleasePageList | null,
	isPageKeptByUrl: IsPageKeptByUrl,
): Set<string> | undefined {
	const pagesWithNote =
		releasePageList?.listedPages.filter((listedPage) => hasFindingNote(listedPage, isPageKeptByUrl)) ?? []
	if (!releasePageList || pagesWithNote.length === 0) {
		return undefined
	}

	// a page with a place keeps its outdated Finding until the new note is saved
	const waitingResources = releasePageList.listedPages
		.filter(({ resource, hasOutdatedFinding }) => hasOutdatedFinding && !isPageKeptByUrl.has(resource.url))
		.map(({ resource }) => resource)
	const nextResources = toNextResources({ releasePageList, waitingResources, isPageKeptByUrl })
	return new Set([...pagesWithNote.map(({ resource }) => resource), ...nextResources].map(({ url }) => url))
}

type ToListedPageOptions = {
	resourceRow: typeof resources.$inferSelect
	packageRelease: PackageRelease
	findingRow?: TopicFindingRow
	topicContextHash: string
}

function toListedPage({ resourceRow, packageRelease, findingRow, topicContextHash }: ToListedPageOptions): ListedPage {
	// compare the major versions, because a maker can explain the next major version at the same address
	const hasFinding =
		findingRow !== undefined &&
		toMajorVersionPart(findingRow.packageVersion ?? "") === toMajorVersionPart(packageRelease.packageVersion)

	// a page with changed notes has no embedding
	// a page of the last Scan can't be read now, so it needs no review
	const isPageReviewed =
		hasFinding && findingRow.reviewedContextHash === topicContextHash && resourceRow.embedding !== null
	return {
		resource: { ...resourceRow, packageRelease: { ...packageRelease, hasFinding } },
		shouldReviewPage: !packageRelease.isFromLastScan && !isPageReviewed,
		hasOutdatedFinding: findingRow !== undefined && !hasFinding,
	}
}

// whether the Topic has a note about this version of the package, after what the review did so far
function hasFindingNote({ resource }: ListedPage, isPageKeptByUrl: IsPageKeptByUrl): boolean {
	return isPageKeptByUrl.get(resource.url) ?? resource.packageRelease.hasFinding
}

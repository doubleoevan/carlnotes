// ingest the pages on which the makers of popular packages explain a new major version
// code chooses the packages, and no model runs

import type { SkillRegistry } from "@carlnotes/contracts/packageSkills"
import { toRegistryName } from "../inspections/packageCoverage"
import { collectReleasePages, type FindingPage, type ReleasePage } from "../majorReleases/collectReleasePages"
import { loadTopicFindings, type TopicFindingRow } from "../review/maxTopicFindings"
import type { IngestedResource, IngestResult, SourceIngester } from "./ingester"
import { toResourceKind } from "./normalize"
import { reportIngestFailure } from "./reportIngestFailure"

/**
 * Returns the pages of the list, the best first. A registry that doesn't respond keeps its pages of the last Scan.
 * Throws an error if nothing can be read and the Topic has no list yet.
 */
export const packageRegistriesIngester: SourceIngester = async (topicSource, ingestContext) => {
	const topicFindings = await loadTopicFindings(topicSource.topicId)
	if (!topicFindings) {
		return { resources: [], costDollars: 0 }
	}

	// start from the list of the last Scan
	const stopSignal = ingestContext?.stopSignal
	const findingPages = topicFindings.findingRows.flatMap(toFindingPages)
	try {
		const { releasePages, unreadRegistries } = await collectReleasePages({
			findingPages,
			maxTopicFindings: topicFindings.maxTopicFindings,
			now: new Date(),
			signal: stopSignal,
		})
		return toIngestResult(releasePages, toFallbackMode(unreadRegistries))
	} catch (collectError) {
		// a stopped Scan ends here, and a Topic without a list has no pages to keep
		stopSignal?.throwIfAborted()
		const listedPages = findingPages.filter(({ isExemptFinding }) => !isExemptFinding)
		if (listedPages.length === 0) {
			throw collectError
		}

		// report the failure and keep the list of the last Scan
		reportIngestFailure({
			failureMessage: "the list of major versions can't be read",
			error: collectError,
			failureDetails: { sourceId: topicSource.id },
		})
		return toIngestResult(listedPages, "the last list, because the new list could not be read")
	}
}

// the page of a Finding with a package, or nothing for a Finding without a package
function toFindingPages(findingRow: TopicFindingRow): FindingPage[] {
	const { url, title, packageKey, packageVersion, relevanceScore, isExempt: isExemptFinding } = findingRow
	return packageKey && packageVersion
		? [{ url, title: title ?? "", packageKey, packageVersion, relevanceScore, isExemptFinding, releaseNotesText: null }]
		: []
}

// name the registries whose pages are from the last Scan
function toFallbackMode(unreadRegistries: SkillRegistry[]): string | undefined {
	const registryNames = new Intl.ListFormat("en").format(unreadRegistries.map(toRegistryName))
	return registryNames ? `the last list for ${registryNames}` : undefined
}

function toIngestResult(releasePages: ReleasePage[], fallbackMode?: string): IngestResult {
	return { resources: releasePages.map(toReleasePageResource), costDollars: 0, fallbackMode }
}

function toReleasePageResource({
	url,
	title,
	releaseNotesText,
	packageKey,
	packageVersion,
	relevanceScore,
}: ReleasePage): IngestedResource {
	const packageRelease = { packageKey, packageVersion, relevanceScore }
	const resourceFields = { url, title, kind: toResourceKind(url) }

	// a page of the last Scan keeps its stored notes
	if (releaseNotesText === null) {
		return { ...resourceFields, packageRelease: { ...packageRelease, isFromLastScan: true } }
	}

	// a maker's notes don't always name the package, so the page's title goes above the notes
	return {
		...resourceFields,
		snippet: releaseNotesText,
		fetchedBody: { markdown: `# ${title}\n\n${releaseNotesText}`, etag: null, lastModified: null },
		packageRelease,
	}
}

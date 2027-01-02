// reads one page of a package's maker and splits it into the sections that a Skill job reads
import type { SkillEvidence } from "@carlnotes/contracts/packageSkills"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { FetchStatusError, fetchPublicUrl, isRetryableHttpStatus, readBoundedBody } from "@carlnotes/server/publicFetch"
import { toPageMainText } from "../majorReleases/readReleaseNotesPage"
import { listExplainedVersions, releaseGuideSections } from "./skillGuideSections"
import { skillSourceLocation, stablePackageVersions } from "./skillGuideSources"
import { isFixText } from "./skillMigrationAdvice"
import type { SkillPackageMetadata, SkillReleaseNote } from "./skillPackageReleases"
import { swiftGuideDeclarations, swiftGuideReader } from "./swiftGuideDeclarations"

/** The sections of a page, and the releases that the page explains. */
export type GuidePage = { guideSections: SkillEvidence[]; explainedVersions: string[] }

type ReadGuidePageOptions = {
	packageMetadata: SkillPackageMetadata
	url: string
	signal: AbortSignal
}

/**
 * Returns the sections of a page and the releases that the page explains. Returns no section if the address does not
 * belong to the package. Follows no redirect. Throws an error if the request failed but can work later.
 */
export async function readGuidePage({ packageMetadata, url, signal }: ReadGuidePageOptions): Promise<GuidePage> {
	const sourceLocation = skillSourceLocation(packageMetadata, url)
	if (!sourceLocation) {
		return { guideSections: [], explainedVersions: [] }
	}
	// Reuse a file or release notes that a repository reader fetched, without fetching HTML from GitHub.
	const guideFile = packageMetadata.guides?.get(url)
	const releaseNotes = packageMetadata.releaseNotes?.filter(
		(releaseNote) => releaseNote.url === url && Object.hasOwn(packageMetadata.versions, releaseNote.version),
	)
	if (!guideFile && releaseNotes?.length) {
		const releasePages = await Promise.all(
			releaseNotes.map((releaseNote) => readReleasePage({ packageMetadata, releaseNote, signal })),
		)
		return {
			guideSections: releasePages.flatMap(({ guideSections }) => guideSections),
			explainedVersions: releasePages.flatMap(({ explainedVersions }) => explainedVersions),
		}
	}
	const guideText = guideFile?.text ?? (await fetchGuideText(sourceLocation.readUrl, signal))
	// Require explicit package scope for advisories.
	if (sourceLocation.isAdvisory && !guideText.split(/\s+/).includes(packageMetadata.name)) {
		return { guideSections: [], explainedVersions: [] }
	}
	// Split the page at the headings that name a release.
	const { version, pageVersion } = sourceLocation
	const guideDetails = { ...toSectionPackageFields(packageMetadata), url, version, pageVersion }
	const releaseSections = sourceLocation.isAdvisory ? [] : releaseGuideSections(guideDetails, guideText)
	if (guideFile || releaseSections.length) {
		const guideSections = await addSwiftDeclarations({ packageMetadata, guideSections: releaseSections, signal })
		return { guideSections, explainedVersions: listExplainedVersions(guideDetails, guideText) }
	}
	// Keep each section with its headings if no heading of the page names a release.
	const guideSections = splitSkillGuide(guideText).map((sectionText) => ({
		...toSectionPackageFields(packageMetadata),
		url,
		version,
		text: sectionText,
	}))
	return { guideSections, explainedVersions: [] }
}

type ReadReleasePageOptions = {
	packageMetadata: SkillPackageMetadata
	releaseNote: SkillReleaseNote
	signal: AbortSignal
}

/**
 * Returns the sections of a release's notes. Follows no link in the notes.
 */
export async function readReleasePage({
	packageMetadata,
	releaseNote,
	signal,
}: ReadReleasePageOptions): Promise<GuidePage> {
	const { url, version, text } = releaseNote
	const guideDetails = { ...toSectionPackageFields(packageMetadata), url, version, pageVersion: version }
	const guideSections = await addSwiftDeclarations({
		packageMetadata,
		guideSections: releaseGuideSections(guideDetails, text),
		signal,
	})
	// Call a release explained only if its notes gave a section.
	return { guideSections, explainedVersions: guideSections.length ? [version] : [] }
}

// the fields that every section of a package has
function toSectionPackageFields(
	packageMetadata: SkillPackageMetadata,
): Pick<SkillEvidence, "registry" | "name" | "versions"> {
	const { name, registry = "npm" } = packageMetadata
	return { registry, name, versions: stablePackageVersions(packageMetadata) }
}

async function fetchGuideText(url: string, signal: AbortSignal): Promise<string> {
	const guideResponse = await fetchPublicUrl(url, {
		redirect: "manual",
		signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
	})
	if (isRetryableHttpStatus(guideResponse.status)) {
		throw new FetchStatusError("package guide", guideResponse.status)
	}
	if (!guideResponse.ok) {
		return ""
	}
	// Exclude scripts and menus before slicing the document.
	const guideBody = await readBoundedBody({ response: guideResponse, label: "package guide", maxBytes: 1000000 })
	return guideResponse.headers.get("content-type")?.includes("text/html") ? toPageMainText(guideBody) : guideBody
}

type AddSwiftDeclarationsOptions = {
	packageMetadata: SkillPackageMetadata
	guideSections: SkillEvidence[]
	signal: AbortSignal
}

// Add the declarations that a Swift guide leaves out, because the compiler needs their exact spelling.
async function addSwiftDeclarations({
	packageMetadata,
	guideSections,
	signal,
}: AddSwiftDeclarationsOptions): Promise<SkillEvidence[]> {
	if (packageMetadata.registry !== "swift") {
		return guideSections
	}
	// Preserve the original excerpt if a release tree or declaration is unavailable.
	const swiftRepositoryReader = swiftGuideReader(signal)
	return runWithConcurrency(guideSections, 2, async (guideSection) => {
		if (isFixText(guideSection.text)) {
			return guideSection
		}
		try {
			return await swiftGuideDeclarations(packageMetadata, guideSection, signal, swiftRepositoryReader)
		} catch {
			// Propagate cancellation before falling back to the original guide.
			signal.throwIfAborted()
			return guideSection
		}
	})
}

/**
 * Splits a text at its headings and keeps the latest release and change headings on each part.
 */
export function splitSkillGuide(guideText: string): string[] {
	let releaseHeading = ""
	let changeHeading = ""
	const sectionTexts: string[] = []
	// Keep the current release and the latest change heading together.
	for (const guidePart of guideText.split(/(?=^#{2,3} [^\n]+)/m)) {
		if (guidePart.startsWith("## ")) {
			releaseHeading = guidePart.split("\n")[0]!.slice(0, 180)
			changeHeading = ""
		} else if (guidePart.startsWith("### ")) {
			changeHeading = guidePart.split("\n")[0]!.slice(0, 180)
		}
		// Bound each excerpt before serializing it for the model.
		for (const guideExcerpt of guidePart.match(/[\s\S]{1,3000}/gu) ?? []) {
			if (guideExcerpt.trim().length >= 40) {
				// Restore headings omitted by a chunk boundary.
				const missingHeadings = [releaseHeading, changeHeading].filter(
					(currentHeading) => currentHeading && !guideExcerpt.startsWith(currentHeading),
				)
				sectionTexts.push([...missingHeadings, guideExcerpt].join("\n"))
			}
		}
	}
	return sectionTexts
}

// the titles of a Topic's Inspection Findings: a few plain words each that say what goes wrong, written after an
// Inspection's comparison and by the titles backfill. each schema-locked call on the cheap finding titles model titles
// up to 100 of the Topic's untitled findings, keyed by id, with a shorter title for each in case the first is too long.
// the calls go on until every untitled finding had its turn. a finding whose titles both fail their checks stays
// untitled, and the next Inspection tries it again
import { toChunks } from "@carlnotes/contracts/arrays"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { MAX_FINDING_TITLE_CHARS, toFileName } from "@carlnotes/contracts/inspectionFindings"
import {
	INSPECTION_KIND_NAMES,
	INSPECTION_SUBJECT_NAMES,
	toInspectionFindingSubject,
} from "@carlnotes/contracts/inspections"
import { toOneLineText } from "@carlnotes/contracts/text"
import { db } from "@carlnotes/db"
import { billingSubscriptions } from "@carlnotes/db/schema/billing"
import { inspectionFindings, inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadSecurityConductBlock } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm"
import { z } from "zod"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"
import { redactInspectionSecretValues } from "./secretValues"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// the most findings one call titles, the most words a title holds, and the most the shorter title the call adds holds
const TITLE_BATCH_SIZE = 100
const MAX_TITLE_WORDS = 8
const MAX_SHORTER_TITLE_WORDS = 5

// a quotation mark or a backtick, which no title holds
const QUOTE_PATTERN = /["`“”]/

// Legacy backfills have no owner credential. Check both the original charge and current plan before reading text.
const PLATFORM_PAID_PUBLIC_FINDING = sql`exists (select 1 from ${inspectionRepositories}
	join ${inspections} on ${inspections.id}=${inspectionFindings.firstInspectionId}
	join ${billingSubscriptions} on ${billingSubscriptions.userId}=${inspectionRepositories.ownerId}
	where ${inspectionRepositories.topicId}=${inspectionFindings.topicId}
	and ${inspections.topicId}=${inspectionRepositories.topicId}
	and ${inspectionRepositories.repositoryVisibility}='public' and ${inspections.repositoryVisibility}='public'
	and ${inspectionRepositories.githubGrantId} is null and ${inspectionRepositories.pauseReason} is null
	and ${billingSubscriptions.inspectionPayer}='platform' and ${inspections.inspectionPayer}='platform')`

// the call's output. code checks each title's words, length, and id, which structured outputs do not enforce
const inspectionFindingTitlesOutput = z.strictObject({
	titles: z.array(z.strictObject({ id: z.string(), title: z.string(), shorterTitle: z.string() })),
})
type InspectionFindingTitlesOutput = z.infer<typeof inspectionFindingTitlesOutput>

// one untitled finding as the call reads it and the checks compare its title with
export type UntitledInspectionFinding = Pick<
	typeof inspectionFindings.$inferSelect,
	"id" | "findingType" | "subject" | "filePath" | "mechanism"
>

// how many findings the calls titled, how many had no title before them, and what they cost
export type InspectionFindingTitlesResult = { titledCount: number; untitledCount: number; dollars: number }

// one call's saved titles and its cost
type SavedTitleBatch = Pick<InspectionFindingTitlesResult, "titledCount" | "dollars">

/**
 * Titles a Topic's untitled findings, oldest first, and returns how many it titled with the cost of its calls. A Topic
 * with no untitled finding makes no call. Reports each saved batch, so a caller knows them if a later call fails.
 */
export async function writeInspectionFindingTitles({
	topicId,
	inspectionKind,
	isBackfill = false,
	reportSavedBatch,
}: {
	isBackfill?: boolean
	topicId: string
	inspectionKind: InspectionKind
	reportSavedBatch?: (savedBatch: SavedTitleBatch) => void
}): Promise<InspectionFindingTitlesResult> {
	return requestTitleBatches({
		inspectionKind,
		inspectionFindings: await loadUntitledInspectionFindings(topicId, isBackfill),
		reportSavedBatch,
		saveTitles: async (batchTitles) => {
			// no visitor's copy of the Topic's page shows the findings untitled
			const savedTitleCount = await saveInspectionFindingTitles(topicId, batchTitles)
			if (savedTitleCount) {
				await clearVisitorPagesOfTopic(topicId)
			}
			return savedTitleCount
		},
	})
}

// Request titles for every finding, one batch in each call, and save each batch before the next.
async function requestTitleBatches({
	inspectionKind,
	inspectionFindings,
	saveTitles,
	reportSavedBatch,
}: {
	inspectionKind: InspectionKind
	inspectionFindings: UntitledInspectionFinding[]
	saveTitles: (batchTitles: Map<string, string>) => Promise<number>
	reportSavedBatch?: (savedBatch: SavedTitleBatch) => void
}): Promise<InspectionFindingTitlesResult> {
	let titledCount = 0
	let dollars = 0
	for (const findingBatch of toChunks(inspectionFindings, TITLE_BATCH_SIZE)) {
		// title the batch, and count what it cost even if it titles nothing
		const titleBatch = await requestInspectionFindingTitles({ inspectionKind, inspectionFindings: findingBatch })
		dollars += titleBatch.dollars

		// save its titles before the next call
		const savedTitleCount = await saveTitles(titleBatch.titles)
		titledCount += savedTitleCount
		reportSavedBatch?.({ titledCount: savedTitleCount, dollars: titleBatch.dollars })

		// stop after a batch that saves no title
		if (!savedTitleCount) {
			break
		}
	}
	return { titledCount, untitledCount: inspectionFindings.length, dollars }
}

/**
 * Asks the kind's titles model for the findings' titles in one call, and returns the titles that pass their checks,
 * keyed by finding id, with the call's cost. A Security title has any secret value redacted. A refused or unreadable
 * result returns no title.
 */
export async function requestInspectionFindingTitles({
	inspectionKind,
	inspectionFindings,
}: {
	inspectionKind: InspectionKind
	inspectionFindings: UntitledInspectionFinding[]
}): Promise<{ titles: Map<string, string>; dollars: number }> {
	// the call over their types and mechanisms
	const { prompt: titlesPrompt } = await buildInspectionFindingTitlesPrompt({ inspectionKind, inspectionFindings })
	const call = await sendSchemaLockedInspectionCall({
		inspectionKind,
		role: "inspectionFindingTitles",
		prompt: titlesPrompt,
		outputSchema: inspectionFindingTitlesOutput,
	})
	if (!call.output) {
		return { titles: new Map(), dollars: call.dollars }
	}

	// the titles that pass their checks, a Security title with any secret value redacted
	const checkedTitles = toInspectionFindingTitles(call.output, inspectionFindings)
	const redactedTitles = new Map(
		[...checkedTitles].map(([inspectionFindingId, inspectionFindingTitle]) => [
			inspectionFindingId,
			redactInspectionSecretValues(inspectionKind, inspectionFindingTitle),
		]),
	)
	return { titles: redactedTitles, dollars: call.dollars }
}

/**
 * Returns the titles in the call's output that pass their checks, keyed by finding id: the title, or else the shorter
 * title, as one line of at most 8 words and 80 characters with no trailing period, no quotation mark, and not the
 * finding's file path or file name, for a finding the call was given. The first usable title of an id wins.
 */
export function toInspectionFindingTitles(
	output: InspectionFindingTitlesOutput,
	inspectionFindings: UntitledInspectionFinding[],
): Map<string, string> {
	const inspectionFindingById = new Map(
		inspectionFindings.map((inspectionFinding) => [inspectionFinding.id, inspectionFinding]),
	)
	const titles = new Map<string, string>()
	for (const { id, title, shorterTitle } of output.titles) {
		// a title of a finding the call was not given, or of one already titled, is left out
		const inspectionFinding = inspectionFindingById.get(id)
		if (!inspectionFinding || titles.has(id)) {
			continue
		}

		// the first of the two titles that passes its checks, as one line with no trailing period
		const usableTitle = [title, shorterTitle]
			.map((proposedTitle) => toOneLineText(proposedTitle).replace(/\.+$/, "").trim())
			.find((proposedTitle) => isUsableTitle(proposedTitle, inspectionFinding.filePath))
		if (usableTitle) {
			titles.set(id, usableTitle)
		}
	}

	// the usable titles, keyed by finding id
	return titles
}

/**
 * Builds the finding titles prompt, with each finding's id, type, and mechanism fenced.
 */
export async function buildInspectionFindingTitlesPrompt({
	inspectionKind,
	inspectionFindings,
}: {
	inspectionKind: InspectionKind
	inspectionFindings: UntitledInspectionFinding[]
}): Promise<BuiltPrompt> {
	// one line for each finding, then the template with the Security conduct rule for a Security inspection and the
	// findings fenced
	const inspectionFindingLines = inspectionFindings.map(
		({ id, findingType, subject, mechanism }) =>
			`- ${id}, ${findingType} (${INSPECTION_SUBJECT_NAMES[toInspectionFindingSubject({ findingType, subject })]}): ${mechanism}`,
	)
	const [{ template: promptTemplate, name: promptName, registryPrompt }, securityConductBlock] = await Promise.all([
		fetchPromptTemplate("inspection-finding-titles"),
		loadSecurityConductBlock(inspectionKind),
	])
	const prompt = writePrompt(
		promptTemplate,
		{ findings: inspectionFindingLines.join("\n") },
		{
			inspectionKindName: INSPECTION_KIND_NAMES[inspectionKind],
			securityConductBlock,
			titleMaxWords: String(MAX_TITLE_WORDS),
			titleMaxChars: String(MAX_FINDING_TITLE_CHARS),
			shorterTitleMaxWords: String(MAX_SHORTER_TITLE_WORDS),
		},
	)
	return { prompt, name: promptName, registryPrompt }
}

// whether a title is a few words within the limits, with no quotation mark and no path to the finding's file
function isUsableTitle(title: string, filePath: string): boolean {
	// a title within the length and word limits
	const wordCount = title.split(" ").length
	if (!title || title.length > MAX_FINDING_TITLE_CHARS || wordCount > MAX_TITLE_WORDS) {
		return false
	}

	// with no quotation mark, file path, or file name
	const fileName = toFileName(filePath)
	const lowerTitle = title.toLowerCase()
	return !QUOTE_PATTERN.test(title) && ![filePath, fileName].some((path) => lowerTitle.includes(path.toLowerCase()))
}

// a Topic's untitled findings, oldest first
function loadUntitledInspectionFindings(topicId: string, isBackfill: boolean): Promise<UntitledInspectionFinding[]> {
	return db
		.select({
			id: inspectionFindings.id,
			findingType: inspectionFindings.findingType,
			subject: inspectionFindings.subject,
			filePath: inspectionFindings.filePath,
			mechanism: inspectionFindings.mechanism,
		})
		.from(inspectionFindings)
		.where(
			and(
				eq(inspectionFindings.topicId, topicId),
				isNull(inspectionFindings.title),
				isBackfill ? PLATFORM_PAID_PUBLIC_FINDING : undefined,
			),
		)
		.orderBy(asc(inspectionFindings.createdAt), asc(inspectionFindings.id))
}

// Save the batch in one update. A finding titled by another writer keeps its title.
async function saveInspectionFindingTitles(topicId: string, titles: Map<string, string>): Promise<number> {
	if (!titles.size) {
		return 0
	}

	// Bind each title with its column encoder so the database receives only ciphertext.
	const cases = [...titles].map(([id, title]) => sql`when ${id} then ${sql.param(title, inspectionFindings.title)}`)
	const savedRows = await db
		.update(inspectionFindings)
		.set({ title: sql`case ${inspectionFindings.id} ${sql.join(cases, sql` `)} end` })
		.where(
			and(
				eq(inspectionFindings.topicId, topicId),
				inArray(inspectionFindings.id, [...titles.keys()]),
				isNull(inspectionFindings.title),
			),
		)
		.returning({ id: inspectionFindings.id })
	return savedRows.length
}

/** Title a stopped pass from private evidence before the comparison makes it visible. */
export async function requestStoppedInspectionTitles(
	inspectionKind: InspectionKind,
	findingReports: VerifiedInspectionFinding[],
): ReturnType<typeof requestInspectionFindingTitles> {
	// each report as the call reads it, keyed by its fingerprint
	const untitledReports = findingReports.map(
		({ fingerprint, findingType, subject: inspectionSubject, filePath, mechanism }) => ({
			id: fingerprint,
			findingType,
			subject: inspectionSubject,
			filePath,
			mechanism,
		}),
	)

	// collect the titles of every batch
	const titles = new Map<string, string>()
	const { dollars } = await requestTitleBatches({
		inspectionKind,
		inspectionFindings: untitledReports,
		saveTitles: async (batchTitles) => {
			for (const [fingerprint, title] of batchTitles) {
				titles.set(fingerprint, title)
			}
			return batchTitles.size
		},
	})
	return { titles, dollars }
}

/** Limit fallback titles to the fixed check name. Never copy the mechanism or untrusted source text. */
export function stoppedInspectionTitle({ findingType }: Pick<VerifiedInspectionFinding, "findingType">): string {
	const titleWords = findingType
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.toLowerCase()
		.split(" ")
		.slice(0, MAX_TITLE_WORDS)
	// Capitalize the first word of the fallback title.
	const titleText = titleWords.join(" ").slice(0, MAX_FINDING_TITLE_CHARS)
	return titleText.charAt(0).toUpperCase() + titleText.slice(1)
}

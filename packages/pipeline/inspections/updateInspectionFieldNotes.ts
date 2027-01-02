// Field notes use the shared budget left after architecture, rechecks and fix guidance.
// Saving the notes once prevents a retry from paying for the same update.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionDismissalReason } from "@carlnotes/contracts/inspectionFindings"
import {
	INSPECTION_KIND_NAMES,
	INSPECTION_SUBJECT_NAMES,
	toInspectionFindingSubject,
} from "@carlnotes/contracts/inspections"
import { toOneLineText } from "@carlnotes/contracts/text"
import { TOPIC_MEMORY_TEXT_LIMIT } from "@carlnotes/contracts/topicMemories"
import { db } from "@carlnotes/db"
import { inspectionFieldNotes } from "@carlnotes/db/schema/inspectionFieldNotes"
import { inspectionFindingEvents, inspectionFindings } from "@carlnotes/db/schema/inspections"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadSecurityConductBlock } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { reportError } from "@carlnotes/server/monitoring"
import { and, desc, eq, inArray, ne, or, type SQL, sql } from "drizzle-orm"
import { z } from "zod"
import { toRatingNoteLine } from "../topicMemoryPrompt"
import type { InspectionCheckpoint } from "./inspectionCheckpoint"
import { chargeInspection } from "./inspectionCost"
import {
	type ActiveInspectionFieldNote,
	loadActiveInspectionFieldNotes,
	loadRejectedInspectionFieldNoteTexts,
} from "./inspectionFieldNotes"
import { loadPinnedInspection, toPinnedCheckpointStore } from "./inspectionStages"
import type { InspectionArchitecture } from "./readInspectionArchitecture"
import { type SchemaLockedInspectionCallResult, sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"
import { redactInspectionSecretValues } from "./secretValues"

// the most field notes one Inspection adds, and the most active field notes the call reads
const MAX_ADDED_FIELD_NOTES = 12
const FIELD_NOTE_READ_LIMIT = 100

// the most findings and dismissed findings the call reads, the most recently seen first
const MAX_PROMPT_FINDINGS = 80
const MAX_PROMPT_DISMISSED_FINDINGS = 40

// each dismissal reason in plain words
const ISSUE_DISMISSAL_REASON_WORDS: Record<InspectionDismissalReason, string> = {
	wontFix: "won't fix",
	falsePositive: "false positive",
}

// the call's output. code limits the count and each text's length, which structured outputs do not enforce
const inspectionFieldNotesOutput = z.strictObject({
	addedFieldNotes: z.array(z.strictObject({ text: z.string() })),
	outdatedFieldNoteIds: z.array(z.string()),
})
export type InspectionFieldNotesOutput = z.infer<typeof inspectionFieldNotesOutput>

// how the step ended: notes written with their counts, written before, or skipped with no call or no usable result
export type InspectionFieldNotesUpdate =
	| { status: "written"; addedCount: number; outdatedCount: number }
	| { status: "alreadyWritten" | "noArchitecture" | "limitSpent" | "noOutput" }

// one finding as the prompt lists it
type InspectionFieldNotePromptFinding = Pick<
	typeof inspectionFindings.$inferSelect,
	"status" | "findingType" | "subject" | "impact" | "filePath" | "symbolName" | "startLine" | "endLine" | "mechanism"
>

// one dismissed finding as the prompt lists it, with the reason, the note, and when it was last dismissed
type PromptDismissedFinding = Pick<
	typeof inspectionFindings.$inferSelect,
	"findingType" | "subject" | "filePath" | "symbolName" | "mechanism" | "issueDismissalReason" | "note"
> & { dismissedAt: Date | null }

// what the prompt is written from
export type InspectionFieldNotesPromptInput = {
	inspectionKind: InspectionKind
	repositoryName: string
	architecture: InspectionArchitecture
	// the findings, the dismissed ones, and the active and rejected field notes
	findings: InspectionFieldNotePromptFinding[]
	dismissedFindings: PromptDismissedFinding[]
	fieldNotes: ActiveInspectionFieldNote[]
	rejectedFieldNotes: string[]
}

/**
 * Writes an Inspection's field notes once and returns how the step ended. A spent limit, a checkpoint with no
 * architecture read, or a refused or unreadable result writes nothing, and the last is reported.
 */
export async function updateInspectionFieldNotes({
	signal,
	inspectionId,
	reservedCents,
}: {
	inspectionId: string
	reservedCents: number
	signal?: AbortSignal
}): Promise<InspectionFieldNotesUpdate> {
	// an Inspection that already wrote or kept a field note makes no call
	const pinned = await loadPinnedInspection(inspectionId)
	if (await hasWrittenFieldNotes(inspectionId)) {
		return { status: "alreadyWritten" }
	}

	// Skip the model call when earlier checks spent the shared budget.
	const checkpoint = await toPinnedCheckpointStore(pinned, reservedCents).read()
	if (!checkpoint?.architecture) {
		return { status: "noArchitecture" }
	}
	if (toFieldNotesLimitDollars(checkpoint) <= 0) {
		return { status: "limitSpent" }
	}

	// the call over the Topic's findings and field notes, charged before its result is read
	const [fieldNoteInspectionFindings, dismissedFindings, fieldNotes, rejectedFieldNotes] = await Promise.all([
		loadPromptFindings(pinned.topicId),
		loadPromptDismissedFindings(pinned.topicId),
		loadActiveInspectionFieldNotes(pinned.topicId, FIELD_NOTE_READ_LIMIT),
		loadRejectedInspectionFieldNoteTexts(pinned.topicId),
	])
	const { githubOwner, githubName } = pinned.repository
	const call = await sendInspectionFieldNotesCall(
		{
			inspectionKind: pinned.inspectionKind,
			repositoryName: `${githubOwner}/${githubName}`,
			architecture: checkpoint.architecture.read,
			findings: fieldNoteInspectionFindings,
			dismissedFindings,
			fieldNotes,
			rejectedFieldNotes,
		},
		signal,
	)
	await chargeInspection({
		inspectionId,
		billedUserId: pinned.billedUserId,
		reservedCents,
		dollars: call.dollars,
		...(pinned.progressRevision != null ? { stepKey: "fieldNotes" } : {}),
	})

	// a refused or unreadable result is reported and writes nothing
	if (!call.output) {
		reportError(new Error(`the field notes call returned no result: ${call.stopReason}`), "inspection", {
			inspectionId,
		})
		return { status: "noOutput" }
	}

	// the notes written, a Security note with any secret value redacted, and no visitor's copy of the Topic's page shows
	// the old count
	const redactedOutput = {
		...call.output,
		addedFieldNotes: call.output.addedFieldNotes.map(({ text: fieldNoteText }) => ({
			text: redactInspectionSecretValues(pinned.inspectionKind, fieldNoteText),
		})),
	}
	const fieldNoteChanges = toFieldNoteChanges(redactedOutput, fieldNotes, rejectedFieldNotes)
	await writeFieldNoteChanges({ inspectionId, topicId: pinned.topicId, ...fieldNoteChanges })
	await clearVisitorPagesOfTopic(pinned.topicId)
	return {
		status: "written",
		addedCount: fieldNoteChanges.addedTexts.length,
		outdatedCount: fieldNoteChanges.outdatedIds.length,
	}
}

/**
 * Returns the dollars the field notes call may spend: what the architecture read, rechecks and guidance left.
 */
export function toFieldNotesLimitDollars({
	architecture,
	rechecks,
	guidanceDollars = 0,
}: InspectionCheckpoint): number {
	if (!architecture) {
		return 0
	}
	return Math.max(
		0,
		architecture.sharedLimitDollars - architecture.dollars - (rechecks?.spentDollars ?? 0) - guidanceDollars,
	)
}

/**
 * Returns what the call's output changes: the new texts, one line each, unique, within the length limit and at most 12,
 * never a rejected note's text, the given active notes it marks outdated, and the given active notes it keeps.
 */
export function toFieldNoteChanges(
	output: InspectionFieldNotesOutput,
	fieldNotes: Pick<ActiveInspectionFieldNote, "id" | "text">[],
	rejectedFieldNotes: string[] = [],
): { addedTexts: string[]; outdatedIds: string[]; keptIds: string[] } {
	// the outdated ids among the notes the call was given, and the rest of them kept
	const givenIds = new Set(fieldNotes.map(({ id }) => id))
	const outdatedIds = [...new Set(output.outdatedFieldNoteIds)].filter((id) => givenIds.has(id))
	const keptIds = fieldNotes.flatMap(({ id }) => (outdatedIds.includes(id) ? [] : [id]))

	// the new texts that no kept note, rejected note, or earlier new text already says word for word
	const keptTexts = fieldNotes.flatMap(({ id, text }) => (keptIds.includes(id) ? [text] : []))
	const seenTexts = new Set([...keptTexts, ...rejectedFieldNotes].map(toTextKey))
	const addedTexts: string[] = []
	for (const { text } of output.addedFieldNotes) {
		// an empty, overlong, or repeated text is left out
		const oneLineText = toOneLineText(text)
		if (!oneLineText || oneLineText.length > TOPIC_MEMORY_TEXT_LIMIT || seenTexts.has(toTextKey(oneLineText))) {
			continue
		}
		seenTexts.add(toTextKey(oneLineText))
		addedTexts.push(oneLineText)
	}

	// the first 12 new texts, the most useful first as the call returned them
	return { addedTexts: addedTexts.slice(0, MAX_ADDED_FIELD_NOTES), outdatedIds, keptIds }
}

/**
 * Sends the call that writes a repository's new field notes and names the outdated ones.
 */
export async function sendInspectionFieldNotesCall(
	fieldNotesPromptInput: InspectionFieldNotesPromptInput,
	signal?: AbortSignal,
): Promise<SchemaLockedInspectionCallResult<InspectionFieldNotesOutput>> {
	const { prompt } = await buildInspectionFieldNotesPrompt(fieldNotesPromptInput)
	const { inspectionKind } = fieldNotesPromptInput
	return sendSchemaLockedInspectionCall({ inspectionKind, prompt, signal, outputSchema: inspectionFieldNotesOutput })
}

/**
 * Builds the field notes prompt, with the repository, the architecture, the findings, the active field notes with their
 * raters' thumbs and notes, and the rejected field notes fenced.
 */
export async function buildInspectionFieldNotesPrompt({
	inspectionKind,
	repositoryName,
	architecture,
	findings: fieldNoteInspectionFindings,
	dismissedFindings,
	fieldNotes,
	rejectedFieldNotes,
}: InspectionFieldNotesPromptInput): Promise<BuiltPrompt> {
	// one line for each finding, dismissed finding, field note with its raters' notes under it, and rejected note
	const findingLines = fieldNoteInspectionFindings.map(
		(inspectionFinding) =>
			`- ${inspectionFinding.status}, ${inspectionFinding.impact} impact ${inspectionFinding.findingType} (${INSPECTION_SUBJECT_NAMES[toInspectionFindingSubject(inspectionFinding)]}) in ${inspectionFinding.symbolName} at ${inspectionFinding.filePath} lines ${inspectionFinding.startLine} to ${inspectionFinding.endLine}: ${inspectionFinding.mechanism}`,
	)
	const dismissedFindingLines = dismissedFindings.map(toDismissedFindingLine)
	const fieldNoteLines = fieldNotes.flatMap(({ id, text, feedback }) => [
		`- ${id}: ${toOneLineText(text)}`,
		...feedback.map(toRatingNoteLine),
	])
	const rejectedFieldNoteLines = rejectedFieldNotes.map((text) => `- ${toOneLineText(text)}`)

	// the template with the Security conduct rule for a Security inspection, and every repository, owner, and model
	// value fenced
	const [{ template: promptTemplate, name: promptName, registryPrompt }, securityConductBlock] = await Promise.all([
		fetchPromptTemplate("inspection-field-notes"),
		loadSecurityConductBlock(inspectionKind),
	])
	const untrustedValues = {
		repositoryName,
		architecture: toArchitectureText(architecture),
		findings: findingLines.join("\n") || "none",
		dismissedFindings: dismissedFindingLines.join("\n") || "none",
		fieldNotes: fieldNoteLines.join("\n") || "none",
		rejectedFieldNotes: rejectedFieldNoteLines.join("\n") || "none",
	}
	const fieldNotesPrompt = writePrompt(promptTemplate, untrustedValues, {
		inspectionKindName: INSPECTION_KIND_NAMES[inspectionKind],
		securityConductBlock,
	})
	return { prompt: fieldNotesPrompt, name: promptName, registryPrompt }
}

// whether a field note names the Inspection as the one that wrote it or the last one that kept it
async function hasWrittenFieldNotes(inspectionId: string): Promise<boolean> {
	const [writtenNote] = await db
		.select({ id: inspectionFieldNotes.id })
		.from(inspectionFieldNotes)
		.where(
			or(
				eq(inspectionFieldNotes.firstInspectionId, inspectionId),
				eq(inspectionFieldNotes.lastSeenInspectionId, inspectionId),
			),
		)
		.limit(1)
	return Boolean(writtenNote)
}

// add the new notes, mark the outdated ones, and record the Inspection on the kept ones, in one transaction. each
// update names the Topic, so a note of another Topic is never changed
async function writeFieldNoteChanges({
	inspectionId,
	topicId,
	addedTexts,
	outdatedIds,
	keptIds,
}: {
	inspectionId: string
	topicId: string
} & ReturnType<typeof toFieldNoteChanges>): Promise<void> {
	await db.transaction(async (transaction) => {
		// the new notes, seen first and last by this Inspection
		const seen = { firstInspectionId: inspectionId, lastSeenInspectionId: inspectionId }
		if (addedTexts.length) {
			await transaction.insert(inspectionFieldNotes).values(addedTexts.map((text) => ({ topicId, text, ...seen })))
		}

		// the outdated notes, each update limited to the Topic's own notes
		const topicNote = (ids: string[]): SQL | undefined =>
			and(eq(inspectionFieldNotes.topicId, topicId), inArray(inspectionFieldNotes.id, ids))
		if (outdatedIds.length) {
			await transaction.update(inspectionFieldNotes).set({ status: "outdated" }).where(topicNote(outdatedIds))
		}

		// the kept notes, the Inspection that saw them last
		if (keptIds.length) {
			await transaction
				.update(inspectionFieldNotes)
				.set({ lastSeenInspectionId: inspectionId })
				.where(topicNote(keptIds))
		}
	})
}

// a Topic's findings that are not dismissed, the most recently seen first
function loadPromptFindings(topicId: string): Promise<InspectionFieldNotePromptFinding[]> {
	return db
		.select({
			// the status, what the finding is, and where
			status: inspectionFindings.status,
			findingType: inspectionFindings.findingType,
			subject: inspectionFindings.subject,
			impact: inspectionFindings.impact,
			filePath: inspectionFindings.filePath,
			symbolName: inspectionFindings.symbolName,
			// its lines and its mechanism
			startLine: inspectionFindings.startLine,
			endLine: inspectionFindings.endLine,
			mechanism: inspectionFindings.mechanism,
		})
		.from(inspectionFindings)
		.where(and(eq(inspectionFindings.topicId, topicId), ne(inspectionFindings.status, "dismissed")))
		.orderBy(desc(inspectionFindings.lastSeenAt), inspectionFindings.id)
		.limit(MAX_PROMPT_FINDINGS)
}

// a Topic's dismissed findings with when each was last dismissed, the most recently seen first
function loadPromptDismissedFindings(topicId: string): Promise<PromptDismissedFinding[]> {
	// the newest dismissed event of each finding. drizzle drops the table name from a top-level column in a one-table
	// select, so the subquery nests in an outer sql fragment
	const lastDismissedAtQuery = sql`(
		select max(${inspectionFindingEvents.createdAt}) from ${inspectionFindingEvents}
		where ${inspectionFindingEvents.inspectionFindingId} = ${inspectionFindings.id}
		and ${inspectionFindingEvents.kind} = 'dismissed'
	)`
	return db
		.select({
			// what and where the finding is
			findingType: inspectionFindings.findingType,
			subject: inspectionFindings.subject,
			filePath: inspectionFindings.filePath,
			symbolName: inspectionFindings.symbolName,
			mechanism: inspectionFindings.mechanism,
			// why and when the owners dismissed it
			issueDismissalReason: inspectionFindings.issueDismissalReason,
			note: inspectionFindings.note,
			dismissedAt: sql<Date | null>`${lastDismissedAtQuery}`.mapWith(inspectionFindingEvents.createdAt),
		})
		.from(inspectionFindings)
		.where(and(eq(inspectionFindings.topicId, topicId), eq(inspectionFindings.status, "dismissed")))
		.orderBy(desc(inspectionFindings.lastSeenAt), inspectionFindings.id)
		.limit(MAX_PROMPT_DISMISSED_FINDINGS)
}

// a dismissed finding's line: what and where it is, the reason in plain words, the day, and its note if it has one
function toDismissedFindingLine(inspectionFinding: PromptDismissedFinding): string {
	const reasonWords = inspectionFinding.issueDismissalReason
		? ISSUE_DISMISSAL_REASON_WORDS[inspectionFinding.issueDismissalReason]
		: "no reason given"
	// format the dismissal date and note for the field notes prompt
	const dayWords = inspectionFinding.dismissedAt
		? ` on ${inspectionFinding.dismissedAt.toISOString().slice(0, 10)}`
		: ""
	const noteWords = inspectionFinding.note ? ` Note: ${inspectionFinding.note}` : ""
	return `- ${inspectionFinding.findingType} (${INSPECTION_SUBJECT_NAMES[toInspectionFindingSubject(inspectionFinding)]}) in ${inspectionFinding.symbolName} at ${inspectionFinding.filePath}, dismissed as ${reasonWords}${dayWords}: ${inspectionFinding.mechanism}${noteWords}`
}

// the architecture read as lines: each component with its role and files, each edge, and each risk place
function toArchitectureText(architecture: InspectionArchitecture): string {
	// one line for each component, edge, and risk place
	const componentLines = architecture.components.map(
		(component) => `- ${component.name}: ${component.role} Files: ${component.filePaths.join(", ")}`,
	)
	const edgeLines = architecture.edges.map((edge) => `- ${edge.from} to ${edge.to}: ${edge.label}`)
	const riskPlaceLines = architecture.riskPlaces.map((riskPlace) => `- ${riskPlace.path}: ${riskPlace.description}`)

	// each list under its heading, or none
	return [
		`components:\n${componentLines.join("\n") || "none"}`,
		`edges:\n${edgeLines.join("\n") || "none"}`,
		`risk places:\n${riskPlaceLines.join("\n") || "none"}`,
	].join("\n\n")
}

// a text compared without case or spacing
function toTextKey(text: string): string {
	return toOneLineText(text).toLowerCase()
}

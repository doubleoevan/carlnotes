// the pgEnums and the column helpers that every schema file shares

import { toChunks } from "@carlnotes/contracts/arrays"
import { MOBILE_PLATFORMS } from "@carlnotes/contracts/clientTelemetry"
import { dashboardAccessLevels, dashboardKinds, viewItemKinds } from "@carlnotes/contracts/dashboards"
import {
	attachmentStatuses,
	avatarSources,
	billingIntervals,
	billingSubscriptionProviders,
	chatAttachmentKinds,
	chatTurnKinds,
	daysOfWeek,
	frequencies,
	inspectionKinds,
	inviteAccesses,
	noteVisibilities,
	plans,
	podcastEpisodeKinds,
	podcastEpisodeSpeakers,
	podcastEpisodeStatuses,
	promptVersionOrigins,
	pushNotificationKinds,
	pushReceiptStatuses,
	ratings,
	reactionTypes,
	reportResolutions,
	reportSubjectKinds,
	resourceKinds,
	scanStatuses,
	scheduleChangeKinds,
	skillTeamLanguages,
	sourceKinds,
	sourceVisibilities,
	storedTopicImageOrigins,
	teamRoles,
	topicImageRenderKinds,
	topicImageRenderStatuses,
	topicKinds,
	topicPostDiscussionKinds,
	topicPostDiscussionStatuses,
	topicPostKinds,
	topicVideoStatuses,
	uncheckedImageSubjectKinds,
	visibilities,
	weeksOfMonth,
} from "@carlnotes/contracts/enums"
import { inspectionFixEfforts } from "@carlnotes/contracts/inspectionFindings"
import { toStoredPackageChanges } from "@carlnotes/contracts/inspectionPackageChanges"
import { podcastEpisodeFormats } from "@carlnotes/contracts/podcast"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { decryptPrivateText, encryptPrivateText } from "@carlnotes/server/privateText"
import { type SQL, type SQLWrapper, sql } from "drizzle-orm"
import { customType, pgEnum, text, timestamp } from "drizzle-orm/pg-core"

// domain pgEnums built from the shared value sets
export const sourceKind = pgEnum("source_kind", sourceKinds)
export const resourceKind = pgEnum("resource_kind", resourceKinds)
export const visibility = pgEnum("visibility", visibilities)
export const frequency = pgEnum("frequency", frequencies)
export const dayOfWeek = pgEnum("day_of_week", daysOfWeek)
export const weekOfMonth = pgEnum("week_of_month", weeksOfMonth)
export const scheduleChangeKind = pgEnum("schedule_change_kind", scheduleChangeKinds)
// the enums for a scan's outcome, a podcast episode's status, a finding, and a user's account
export const scanStatus = pgEnum("scan_status", scanStatuses)
export const podcastEpisodeStatus = pgEnum("episode_status", podcastEpisodeStatuses)
// a podcast episode film's status
export const topicVideoStatus = pgEnum("episode_video_status", topicVideoStatuses)
// who speaks a podcast episode's turn, and who answered a question asked from the podcast player
export const podcastEpisodeSpeaker = pgEnum("episode_speaker", podcastEpisodeSpeakers)
export const sourceVisibility = pgEnum("source_visibility", sourceVisibilities)
export const rating = pgEnum("rating", ratings)
export const plan = pgEnum("plan", plans)
// how often a subscription bills, this determines its plan limits and whether it supports metered overage
export const billingInterval = pgEnum("billing_interval", billingIntervals)
// who grants a billing row: the web billing provider, the App Store, Google Play, or an admin plan change
export const billingProvider = pgEnum("billing_provider", billingSubscriptionProviders)
// the attachment async-processing status enum, shared by topic attachments and kept chat attachments
export const attachmentStatus = pgEnum("attachment_status", attachmentStatuses)
// a source's screening status, its own type so the column's type names what it holds
export const sourceStatus = pgEnum("source_status", attachmentStatuses)
// what a kept chat attachment originally was
export const chatAttachmentKind = pgEnum("chat_attachment_kind", chatAttachmentKinds)
// what a chat turn row records
export const chatTurnKind = pgEnum("chat_turn_kind", chatTurnKinds)
// where a user's public avatar image comes from. only oauth and upload have a stored object
export const avatarSource = pgEnum("avatar_source", avatarSources)
// what an unchecked image is for
export const uncheckedImageSubjectKind = pgEnum("unchecked_image_subject_kind", uncheckedImageSubjectKinds)
// a member's team role, and who may address an invite to a user
export const teamRole = pgEnum("team_role", teamRoles)
export const inviteAccess = pgEnum("invite_access", inviteAccesses)
// a Dashboard's kind, and who a dashboard snapshot is built for
export const dashboardKind = pgEnum("dashboard_kind", dashboardKinds)
export const dashboardAccessLevel = pgEnum("dashboard_access_level", dashboardAccessLevels)
// what a daily view count counts, and the format a daily play count counts
export const viewItemKind = pgEnum("view_item_kind", viewItemKinds)
export const podcastEpisodeFormat = pgEnum("podcast_episode_format", podcastEpisodeFormats)
// who may see a note
export const noteVisibility = pgEnum("note_visibility", noteVisibilities)
// where a topic prompt version was saved from
export const promptVersionOrigin = pgEnum("prompt_version_origin", promptVersionOrigins)
// what a report names, and how an admin closed it
export const reportSubjectKind = pgEnum("report_subject_kind", reportSubjectKinds)
export const reportResolution = pgEnum("report_resolution", reportResolutions)
// the type a Reaction holds
export const reactionType = pgEnum("reaction_type", reactionTypes)
// the platform a push device runs on, what a push is about, and what its receipt said
export const pushPlatform = pgEnum("push_platform", MOBILE_PLATFORMS)
export const pushNotificationKind = pgEnum("push_notification_kind", pushNotificationKinds)
export const pushReceiptStatus = pgEnum("push_receipt_status", pushReceiptStatuses)
// where a topic image came from, why a render ran, and where it stands
export const topicImageOrigin = pgEnum("topic_image_origin", storedTopicImageOrigins)
export const topicImageRenderKind = pgEnum("topic_image_render_kind", topicImageRenderKinds)
export const topicImageRenderStatus = pgEnum("topic_image_render_status", topicImageRenderStatuses)
// what a topic post holds: the author's writing, or a link to an article
export const topicPostKind = pgEnum("topic_post_kind", topicPostKinds)
// why a topic post discussion was recorded, and where it stands
export const topicPostDiscussionKind = pgEnum("topic_post_discussion_kind", topicPostDiscussionKinds)
export const topicPostDiscussionStatus = pgEnum("topic_post_discussion_status", topicPostDiscussionStatuses)
// the kind of a Topic, and the language whose Skills a Team holds
export const topicKind = pgEnum("topic_kind", topicKinds)
export const skillTeamLanguage = pgEnum("skill_language", skillTeamLanguages)
// the inspection kind of an inspection Topic, its Inspection Repository, its Inspections, and its Fix Prompt model
// recommendations
export const inspectionKind = pgEnum("inspection_kind", inspectionKinds)
// how much work an Inspection Finding's fix takes, and the fix effort a Fix Prompt model recommendation is for
export const inspectionFixEffort = pgEnum("inspection_fix_effort", inspectionFixEfforts)
// what started a podcast episode
export const podcastEpisodeKind = pgEnum("episode_kind", podcastEpisodeKinds)

/**
 * Returns every table's text primary key column, defaulted by our code and overridden by Better Auth on its own inserts.
 */
// biome-ignore lint/nursery/useExplicitReturnType: drizzle's column builder type is generated, and naming it here would break on an upgrade
export function primaryId() {
	return text("id")
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID())
}

/**
 * Returns the created and updated column pair with time zones, for the app tables that keep both.
 */
// biome-ignore lint/nursery/useExplicitReturnType: drizzle's column builder types are generated, and naming them here would break on an upgrade
export function timestamps() {
	return {
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		// updated_at auto-touches on every table row write
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull(),
	}
}

// a postgres bytea column, which drizzle has no built-in column for
export const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
	dataType() {
		return "bytea"
	},
	// the driver returns a Buffer, which is already a Uint8Array view
	fromDriver(value: Buffer): Uint8Array {
		return value
	},
	toDriver(value: Uint8Array): Buffer {
		return Buffer.from(value)
	},
})

// a text column that is encrypted on every write and decrypted on every mapped read, so a query that names it in a
// select, an insert, an update, or a returning never sees ciphertext. a raw sql read of it returns the ciphertext
export const encryptedText = customType<{ data: string; driverData: string }>({
	dataType(): string {
		return "text"
	},
	fromDriver(storedCiphertext: string): string {
		return decryptStoredText(storedCiphertext)
	},
	toDriver(columnPlaintext: string): string {
		return encryptPrivateText(columnPlaintext)
	},
})

// a jsonb column whose value is encrypted as json text and stored as one json string, so the column keeps its type.
// name its value's type with $type
const encryptedJsonCodec = {
	dataType(): string {
		return "jsonb"
	},
	fromDriver(value: unknown): unknown {
		return JSON.parse(decryptStoredJsonText(value))
	},
	toDriver(value: unknown): string {
		return JSON.stringify(encryptPrivateText(JSON.stringify(value)))
	},
}
export const encryptedJson = customType<{ data: unknown; driverData: string }>(encryptedJsonCodec)

// the marker before a read evidence's gzipped pages and how many of the repository map's files one page holds.
// no json text starts with the marker
const READ_EVIDENCE_MARKER = "gz1:"
const READ_EVIDENCE_PAGE_FILE_COUNT = 500

// a read evidence with its repository map's file list
type ReadEvidenceWithMap = { map?: { files?: unknown[] } } | null

/**
 * Returns a read evidence as a json string of gzipped pages. The whole json text is never in memory.
 */
export function packReadEvidence(readEvidence: unknown): string {
	// an evidence with no file list is one page
	const mapFiles = (readEvidence as ReadEvidenceWithMap)?.map?.files
	if (!Array.isArray(mapFiles)) {
		return JSON.stringify(READ_EVIDENCE_MARKER + toGzippedJson(readEvidence))
	}

	// the evidence's other fields first, then each page of files
	const evidenceFields = {
		...(readEvidence as object),
		map: { ...(readEvidence as ReadEvidenceWithMap)?.map, files: [] },
	}
	const filePages = toChunks(mapFiles, READ_EVIDENCE_PAGE_FILE_COUNT)

	// pack one page at a time and collect each page's json text as the next page is made
	const collectMemory = createMemoryCollection()
	const packedPages = [evidenceFields, ...filePages].map((evidencePage) => {
		collectMemory()
		return toGzippedJson(evidencePage)
	})
	return JSON.stringify(READ_EVIDENCE_MARKER + packedPages.join("."))
}

/**
 * Returns the read evidence of a stored text, parsed page by page. A text with no marker is the evidence's json text.
 */
export function unpackReadEvidence(storedText: string): unknown {
	// a packed text is a json string that starts with the marker
	const storedValue = JSON.parse(storedText)
	if (typeof storedValue !== "string" || !storedValue.startsWith(READ_EVIDENCE_MARKER)) {
		return storedValue
	}

	// the evidence's other fields, then its files from every page in order
	const [fieldsText = "", ...pageTexts] = storedValue.slice(READ_EVIDENCE_MARKER.length).split(".")
	const readEvidence = fromGzippedJson(fieldsText)

	// parse one page at a time and collect each page's json text as the next page is parsed
	const collectMemory = createMemoryCollection()
	const mapFiles: unknown[] = []
	for (const pageText of pageTexts) {
		mapFiles.push(...(fromGzippedJson(pageText) as unknown[]))
		collectMemory()
	}

	// an evidence that was packed in one page keeps the file list that the evidence was packed with
	if (pageTexts.length) {
		;(readEvidence as { map: { files: unknown[] } }).map.files = mapFiles
	}
	return readEvidence
}

// a value's json text, gzipped and in base64
function toGzippedJson(value: unknown): string {
	return Buffer.from(Bun.gzipSync(Buffer.from(JSON.stringify(value)))).toString("base64")
}

// the value of a gzipped json text in base64
function fromGzippedJson(gzippedText: string): unknown {
	return JSON.parse(new TextDecoder().decode(Bun.gunzipSync(Buffer.from(gzippedText, "base64"))))
}

// an encrypted jsonb column for an Inspection's read evidence. the evidence is packed and then encrypted.
// a stored value with no marker reads as the evidence's json text
export const encryptedReadEvidence = customType<{ data: unknown; driverData: string }>({
	...encryptedJsonCodec,
	fromDriver(value: unknown): unknown {
		return unpackReadEvidence(decryptStoredJsonText(value))
	},
	toDriver(value: unknown): string {
		return JSON.stringify(encryptPrivateText(packReadEvidence(value)))
	},
})

// Decode old Tech Stack reports at the same boundary as their encrypted content.
export const encryptedPackageChanges = customType<{ data: unknown; driverData: string }>({
	...encryptedJsonCodec,
	fromDriver(value: unknown): unknown {
		return toStoredPackageChanges(encryptedJsonCodec.fromDriver(value))
	},
})

// the plaintext of a jsonb value that holds one ciphertext string. a driver that parses jsonb returns the string.
// a driver that does not parse jsonb returns the string's json text
function decryptStoredJsonText(value: unknown): string {
	const storedText = typeof value === "string" && value.startsWith('"') ? JSON.parse(value) : value
	return decryptStoredText(String(storedText))
}

// one stored value's plaintext. a value that fails to decrypt is never returned, and nothing of it is in the error
function decryptStoredText(storedText: string): string {
	const plainText = decryptPrivateText(storedText)
	if (plainText === null) {
		throw new Error("an encrypted column holds a value that does not decrypt with ENCRYPTION_KEYS")
	}
	return plainText
}

/**
 * Returns a check's condition that each text column holds only encrypted values, under the enc1: or the enc2: marker.
 * A null value passes, as it passes any check.
 */
export function toCiphertextCheckSql(...textColumns: SQLWrapper[]): SQL {
	const columnChecks = textColumns.map(
		(textColumn) => sql`(${textColumn} like 'enc1:%' or ${textColumn} like 'enc2:%')`,
	)
	return sql.join(columnChecks, sql` and `)
}

/**
 * Returns a check's condition that each encryptedJson column holds only one json string of an encrypted value.
 */
export function toJsonCiphertextCheckSql(...columns: SQLWrapper[]): SQL {
	return toCiphertextCheckSql(...columns.map((column) => sql`(${column} #>> '{}')`))
}

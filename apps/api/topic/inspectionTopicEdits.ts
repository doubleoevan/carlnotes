// the refusal of an edit that changes what code sets on an inspection Topic: its prompt, its frequency, its max
// results, its podcast switch, or its Sources. its name, visibility, scheduled time and weekday, Team, image, and tags
// change as any Topic's do, except its visibility while its repository is paused as unavailable. a manual Scan of one is
// refused too, because an inspection Topic has no Scans

import type { Visibility } from "@carlnotes/contracts/enums"
import { isSecurityVisibilityRefused, SECURITY_VISIBILITY_REFUSAL } from "@carlnotes/contracts/inspections"
import type { UpdateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import { type DbHandle, db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import type { topics } from "@carlnotes/db/schema/topics"
import { eq } from "drizzle-orm"

// an edit or a Scan refused because the Topic is an inspection Topic
export type InspectionTopicRejection = { status: "inspectionTopic" }

// a visibility change refused while the Topic's repository is paused as unavailable
export type RepositoryUnavailableRejection = { status: "repositoryUnavailable" }

// a change that would make a Security Topic public
export type SecurityVisibilityRejection = { status: "securityVisibility" }

// the words of that refused change, which the api returns and Carl repeats
export const REPOSITORY_UNAVAILABLE_VISIBILITY_REFUSAL =
	"Public inspections require a public repository. If access is paused, restore it before inviting anyone."

// a visibility change refused for an unavailable repository or a Security Topic, and the words of each
type InspectionVisibilityRejection = RepositoryUnavailableRejection | SecurityVisibilityRejection
export const INSPECTION_VISIBILITY_REFUSALS: Record<InspectionVisibilityRejection["status"], string> = {
	repositoryUnavailable: REPOSITORY_UNAVAILABLE_VISIBILITY_REFUSAL,
	securityVisibility: SECURITY_VISIBILITY_REFUSAL,
}

/**
 * Returns whether a save was refused for its visibility: an unavailable repository's or a Security Topic's.
 */
export function isInspectionVisibilityRejection(inspectionVisibilityResult: {
	status: string
}): inspectionVisibilityResult is InspectionVisibilityRejection {
	return inspectionVisibilityResult.status in INSPECTION_VISIBILITY_REFUSALS
}

// the words of a refused edit, which the api returns and Carl repeats
export const INSPECTION_TOPIC_EDIT_REFUSAL =
	"This is an inspection Topic: its inspection sets its prompt, frequency, max results, podcast, and Sources, so only its name, visibility, scheduled time and day, Team, image, and tags change."

// the words of a refused manual Scan
export const INSPECTION_TOPIC_SCAN_REFUSAL = "This is an inspection Topic: it runs Inspections, never a Scan."

// the words of a refused rating of an inspection podcast episode's chapter
export const INSPECTION_PODCAST_EPISODE_RATING_REFUSAL =
	"This is an inspection Topic's podcast episode: its chapters take no rating."

// the settings an inspection Topic's settings edit may name
const INSPECTION_TOPIC_SETTINGS = new Set(["name", "visibility", "scheduledTime", "scheduledDayOfWeek", "tags"])

// the columns the update compares
type InspectionTopicColumns = Pick<
	typeof topics.$inferSelect,
	"inspectionKind" | "prompt" | "frequency" | "maxTopicFindings"
>

/**
 * Whether a settings edit of an inspection Topic names a field other than its name, visibility, scheduled time and
 * weekday, and tags.
 */
export function isInspectionTopicSettingsEdit(
	topic: Pick<InspectionTopicColumns, "inspectionKind">,
	namedFields: Record<string, unknown>,
): boolean {
	const namedFieldNames = Object.keys(namedFields)
	return topic.inspectionKind !== null && namedFieldNames.some((fieldName) => !INSPECTION_TOPIC_SETTINGS.has(fieldName))
}

/**
 * Whether the edit form's update of an inspection Topic changes its prompt, its frequency, or its max results, or
 * holds a Source. The form sends every field, so a field equal to the Topic's is no change.
 */
export function isInspectionTopicUpdateChange(topic: InspectionTopicColumns, payload: UpdateTopicPayload): boolean {
	// a Topic that is not an inspection Topic
	if (topic.inspectionKind === null) {
		return false
	}

	// a changed field that code sets, or any Source
	return (
		payload.prompt !== topic.prompt ||
		payload.frequency !== topic.frequency ||
		payload.maxTopicFindings !== topic.maxTopicFindings ||
		payload.sources.length > 0
	)
}

/**
 * Whether an edit changes an inspection Topic's visibility while its Inspection Repository is paused as `unavailable`. An
 * edit that leaves the field alone or makes the Topic private is always safe.
 */
export async function isVisibilityLockedByPause(
	topic: Pick<typeof topics.$inferSelect, "id" | "inspectionKind" | "visibility">,
	visibility: Visibility | undefined,
	handle: DbHandle = db,
): Promise<boolean> {
	// a Topic that is not an inspection Topic, or no change
	if (topic.inspectionKind === null || visibility === undefined || visibility === "private") {
		return false
	}

	// a private repository can be shared by invitation once access is restored
	const [inspectionRepository] = await handle
		.select({
			pauseReason: inspectionRepositories.pauseReason,
			visibility: inspectionRepositories.repositoryVisibility,
		})
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topic.id))
	return (
		inspectionRepository?.pauseReason === "unavailable" ||
		(visibility === "public" && inspectionRepository !== undefined && inspectionRepository.visibility !== "public")
	)
}

// Refuse protected fields and a public Security Topic before moderation. Publication rechecks the pause after locking
// the Topic.
export async function checkInspectionTopicEdit(
	topic: Pick<typeof topics.$inferSelect, "id" | "inspectionKind" | "visibility">,
	visibility: Visibility | undefined,
	changesProtectedFields: boolean,
): Promise<InspectionTopicRejection | RepositoryUnavailableRejection | SecurityVisibilityRejection | null> {
	if (changesProtectedFields) {
		return { status: "inspectionTopic" }
	}

	// a public Security Topic, then a visibility that the repository's pause locks
	if (isSecurityVisibilityRefused(topic.inspectionKind, visibility)) {
		return { status: "securityVisibility" }
	}
	return (await isVisibilityLockedByPause(topic, visibility)) ? { status: "repositoryUnavailable" } : null
}

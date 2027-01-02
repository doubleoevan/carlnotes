// what only an inspection Topic refuses: a visibility that its repository or its kind doesn't allow, a manual Scan and
// a rating of its podcast. fixedTopicSettings.ts refuses a change to a fixed setting
import type { Visibility } from "@carlnotes/contracts/enums"
import { isSecurityVisibilityRefused, SECURITY_VISIBILITY_REFUSAL } from "@carlnotes/contracts/inspections"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { type DbHandle, db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import type { topics } from "@carlnotes/db/schema/topics"
import { eq } from "drizzle-orm"

// a manual Scan refused because the Topic is an inspection Topic
export type InspectionTopicRejection = { status: "inspectionTopic" }

// a visibility refused because the repository is unavailable or private, or because a Security Topic is never public
export type InspectionVisibilityRejection = { status: "repositoryUnavailable" } | { status: "securityVisibility" }

// the refusal text of each visibility that an inspection Topic can't have
export const REPOSITORY_UNAVAILABLE_VISIBILITY_REFUSAL =
	"Public inspections require a public repository. If access is paused, restore it before inviting anyone."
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

// the words of a refused manual Scan
export const INSPECTION_TOPIC_SCAN_REFUSAL = "This is an inspection Topic: it runs Inspections, never a Scan."

// the words of a refused rating of an inspection podcast episode's chapter
export const INSPECTION_PODCAST_EPISODE_RATING_REFUSAL =
	"This is an inspection Topic's podcast episode: its chapters take no rating."

/**
 * Whether an edit changes an inspection Topic's visibility while its Inspection Repository is paused as `unavailable`. An
 * edit that leaves the field alone or makes the Topic private is always safe.
 */
export async function isVisibilityLockedByPause(
	topic: Pick<typeof topics.$inferSelect, "id" | "topicKind">,
	visibility: Visibility | undefined,
	handle: DbHandle = db,
): Promise<boolean> {
	// a Topic that is not an inspection Topic, or no change
	if (!isInspectionTopic(topic) || visibility === undefined || visibility === "private") {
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

/**
 * Returns the refusal of a visibility that the inspection Topic can't have: a public Security Topic, or one that the
 * state of the repository doesn't allow. Returns null for any other visibility.
 */
export async function checkInspectionVisibility(
	topic: Pick<typeof topics.$inferSelect, "id" | "topicKind" | "inspectionKind">,
	visibility: Visibility | undefined,
): Promise<InspectionVisibilityRejection | null> {
	if (isSecurityVisibilityRefused(topic.inspectionKind, visibility)) {
		return { status: "securityVisibility" }
	}
	return (await isVisibilityLockedByPause(topic, visibility)) ? { status: "repositoryUnavailable" } : null
}

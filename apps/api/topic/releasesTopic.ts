// Open Source Releases, the one Topic about new major versions of popular packages: its settings, its creation, and the
// read of its id
import { type CreateReleasesTopicPayload, EMPTY_TOPIC_DRAFT } from "@carlnotes/contracts/topicPayloads"
import { db, isUniqueViolation } from "@carlnotes/db"
import { topics } from "@carlnotes/db/schema/topics"
import { eq } from "drizzle-orm"
import type { AnalyticsProperties } from "../currentUser"
import { loadDefaultTeam } from "../team/defaultTeam"
import { type CreateTopicResult, createTopic } from "./createTopic"

// the settings of a new Releases Topic. packages/contracts/topicKinds.ts has the ones that are fixed
const RELEASES_TOPIC_SETTINGS = {
	topicKind: "releases",
	name: "Open Source Releases",
	prompt: "New major versions of popular packages, and what breaks. Your coding agent may not know these yet.",
	tags: ["open source", "releases"],
	visibility: "public",
	frequency: "weekly",
	scheduledTime: EMPTY_TOPIC_DRAFT.scheduledTime,
	scheduledDayOfWeek: EMPTY_TOPIC_DRAFT.scheduledDayOfWeek,
	isPodcastEnabled: true,
	inviteEmails: [],
	sources: [{ sourceKind: "package_registries", config: {} }],
} satisfies Parameters<typeof createTopic>[1]

/**
 * Returns the id of the Releases Topic, or null if there is none.
 */
export async function loadReleasesTopicId(): Promise<string | null> {
	const [releasesTopic] = await db.select({ id: topics.id }).from(topics).where(eq(topics.topicKind, "releases"))
	return releasesTopic?.id ?? null
}

type CreateReleasesTopicOptions = CreateReleasesTopicPayload & {
	userId: string
	analyticsProperties: AnalyticsProperties
}

/**
 * Creates the Releases Topic for an admin and starts its first Scan, or returns the Topic that exists. The Topic joins
 * the Team that the payload names, or the admin's default Team.
 */
export async function createReleasesTopic({
	userId,
	scheduledTimeZone,
	teamId,
	analyticsProperties,
}: CreateReleasesTopicOptions): Promise<CreateTopicResult> {
	const existingTopicId = await loadReleasesTopicId()
	if (existingTopicId) {
		return { status: "created", id: existingTopicId }
	}

	// create the Topic on the Team that the payload names, or on the admin's default Team
	const draftTeamId = teamId ?? (await loadDefaultTeam(userId))?.teamId
	try {
		return await createTopic(
			userId,
			{ ...RELEASES_TOPIC_SETTINGS, scheduledTimeZone, draftTeamId },
			analyticsProperties,
		)
	} catch (error) {
		// the database allows one Releases Topic. if another request made it at the same moment, return that Topic
		const createdTopicId = isUniqueViolation(error) ? await loadReleasesTopicId() : null
		if (!createdTopicId) {
			throw error
		}
		return { status: "created", id: createdTopicId }
	}
}

// access to a person's profile, their Topic updates, and the Topics they own

import { and, eq, ne, or, type SQL } from "drizzle-orm"
import { isAllowed } from "./authorization"
import { toConvertedPersonalSourcesFilter } from "./personalSourcesAuthority"
import { topics } from "./schema/topics"
import { scanTopicFilter } from "./topicKindFilters"

// the profile owner's access, another admin's access, or the public view available to everyone
export type ProfileReadAccess = "person" | "admin" | "public"

/**
 * Resolves whether to show the person's own profile, an admin's view, or the public profile.
 */
export async function loadProfileReadAccess(profileUserId: string, userId: string | null): Promise<ProfileReadAccess> {
	if (userId === profileUserId) {
		return "person"
	}
	return userId !== null && (await isAllowed(userId, "admin:console")) ? "admin" : "public"
}

/**
 * Returns the filter of the Topics a person owns that a reader opens. The person opens every one, an admin every one
 * but a private Topic whose Personal sources text is not converted. The public view includes public Topics.
 */
export function toOwnTopicFilter(profileUserId: string, profileReadAccess: ProfileReadAccess): SQL | undefined {
	const visibleTopicFilter = {
		person: undefined,
		admin: or(ne(topics.visibility, "private"), toConvertedPersonalSourcesFilter()),
		public: eq(topics.visibility, "public"),
	}[profileReadAccess]
	return and(eq(topics.ownerId, profileUserId), visibleTopicFilter)
}

/**
 * Returns the filter that an admin's read adds to each list of another person's Topics, or undefined for others.
 * An admin finds only the public inspection Topics of another person.
 */
export function toAdminReadFilter(profileReadAccess: ProfileReadAccess): SQL | undefined {
	return profileReadAccess === "admin" ? or(scanTopicFilter, eq(topics.visibility, "public")) : undefined
}

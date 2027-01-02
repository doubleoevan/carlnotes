// the users that the tests of an admin's user search find
import type { SearchedUser } from "./admin"

/** An admin, who searches in most tests. */
export const EVAN_ADMIN = toSearchedUser({ username: "evan", role: "admin" })

/** Another admin. */
export const LAURA_ADMIN = toSearchedUser({ username: "laura", role: "admin" })

/** A user without the admin role. */
export const JO_USER = toSearchedUser({ username: "jo", role: "user" })

/**
 * Returns a found user with an email address made from the username.
 */
export function toSearchedUser({ username, role }: Pick<SearchedUser, "username" | "role">): SearchedUser {
	return { id: `user-${username}`, username, email: `${username}@example.com`, role, avatarVersion: null }
}

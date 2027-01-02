// checks that the user search leaves out the searching admin and lists a searched address that no account has
import { expect, test } from "bun:test"
import type { SearchedUser } from "@carlnotes/contracts/admin"
import { EVAN_ADMIN, JO_USER, LAURA_ADMIN, toSearchedUser } from "@carlnotes/contracts/adminTestFixtures"
import { toUserSearchRows } from "./userSearch"

test("the search finds people of every role but not the person who searches", () => {
	expect(toAdminSearchRows({ foundUsers: [EVAN_ADMIN, LAURA_ADMIN, JO_USER], searchText: "example" })).toEqual({
		otherUsers: [LAURA_ADMIN, JO_USER],
		emailWithoutAccount: null,
	})
})

test("a whole address that no account has is offered in lowercase", () => {
	expect(toAdminSearchRows({ foundUsers: [], searchText: " Team@Roastery-Labs.example " }).emailWithoutAccount).toBe(
		"team@roastery-labs.example",
	)

	// another account's longer address includes the searched address
	const userWithLongerEmail = toSearchedUser({ username: "bo", role: "user" })
	expect(
		toAdminSearchRows({ foundUsers: [userWithLongerEmail], searchText: "o@example.com" }).emailWithoutAccount,
	).toBe("o@example.com")
})

test("a part of an address, a taken address and the own address are not offered", () => {
	for (const { foundUsers, searchText } of [
		{ foundUsers: [], searchText: "team@roastery" },
		{ foundUsers: [], searchText: "" },
		{ foundUsers: [JO_USER], searchText: "JO@example.com" },
		{ foundUsers: [EVAN_ADMIN], searchText: "evan@example.com" },
	]) {
		expect(toAdminSearchRows({ foundUsers, searchText }).emailWithoutAccount).toBeNull()
	}
})

// returns the rows of a search by the searching admin
function toAdminSearchRows({ foundUsers, searchText }: { foundUsers: SearchedUser[]; searchText: string }): {
	otherUsers: SearchedUser[]
	emailWithoutAccount: string | null
} {
	return toUserSearchRows({ foundUsers, signedInUserId: EVAN_ADMIN.id, searchText })
}

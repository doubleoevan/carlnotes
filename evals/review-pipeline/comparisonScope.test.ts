import { expect, test } from "bun:test"
import { canReadPage } from "./comparisonScope"

test("recheck ownership, public evidence and the exact object before a body read", () => {
	// reject every change between selection and use
	const scope = {
		ownerId: "authorized",
		visibility: "public",
		resourceId: "one",
		contentKey: "resources/one/content.md",
		hasAttachments: false,
		hasPrivateSources: false,
	}
	const owners = ["authorized", "second"]
	expect(canReadPage(scope, owners)).toBeTrue()
	expect(canReadPage({ ...scope, ownerId: "second" }, owners)).toBeTrue()
	for (const change of [
		{ ownerId: "third" },
		{ visibility: "private" },
		{ visibility: "invite" },
		{ hasAttachments: true },
		{ hasPrivateSources: true },
		{ contentKey: "resources/two/content.md" },
		{ contentKey: null },
		{ resourceId: ".." },
	]) {
		expect(canReadPage({ ...scope, ...change }, owners)).toBeFalse()
	}
})

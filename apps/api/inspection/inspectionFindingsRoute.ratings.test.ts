// the Inspection Findings routes' thumbs: any signed-in viewer sets and clears their own thumbs with the note beside them,
// and a visitor, a hidden Topic, another Topic's finding, or another value writes nothing
import { afterEach, beforeEach, expect, test } from "bun:test"
import type { InspectionFinding } from "@carlnotes/contracts/inspectionFindings"
import { FINDING_RATING_NOTE_LIMIT } from "@carlnotes/contracts/payloads"

// the signed-in app, the fake tables, and the routes
import { toSignedInApp } from "../testSession"
import { inspectionFindingsRoute } from "./inspectionFindingsRoute"
import {
	fakeTables,
	restoreInspectionFindingsRoute,
	stubInspectionFindingsRoute,
	toInspectionFindingWrites,
	toStoredFinding,
} from "./inspectionFindingsRouteTestFixtures"

// empty fake tables, a Topic that each user but other-user-1 may view, and the cleared page copies recorded
beforeEach(stubInspectionFindingsRoute)

// put the pool and the spies back
afterEach(restoreInspectionFindingsRoute)

// send a user's thumbs on a finding, or a visitor's, and return the status and the body
async function rateFinding(
	userId: string | null,
	findingId: string,
	rating: "up" | "down" | null,
	note?: string,
): Promise<[number, { finding?: InspectionFinding }]> {
	const app = userId ? toSignedInApp(inspectionFindingsRoute, userId) : inspectionFindingsRoute
	const response = await app.request(`/topics/topic-1/inspection-findings/${findingId}/rating`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ rating, note }),
	})
	return [response.status, await response.json()]
}

test("any signed-in viewer sets, replaces, and clears their own thumbs, and nobody else's", async () => {
	// a finding that shared-1 rated up, which a member of a Team the Topic is only shared into may still view
	fakeTables.storedFindings = [toStoredFinding("finding-1")]
	fakeTables.storedRatings = new Map([["finding-1:shared-1", { rating: "up", note: null }]])

	// member-1 rates it up, then replaces that with down, and each response holds their thumbs
	const [upStatus, upBody] = await rateFinding("member-1", "finding-1", "up")
	const [downStatus, downBody] = await rateFinding("member-1", "finding-1", "down")
	expect([upStatus, upBody.finding?.rating, downStatus, downBody.finding?.rating]).toEqual([200, "up", 200, "down"])
	expect(fakeTables.storedRatings.get("finding-1:member-1")?.rating).toBe("down")

	// shared-1, who may not update the finding, clears their thumbs, and member-1's stay
	const [clearStatus, clearBody] = await rateFinding("shared-1", "finding-1", null)
	expect([clearStatus, clearBody.finding?.rating]).toEqual([200, null])
	expect([...fakeTables.storedRatings.keys()]).toEqual(["finding-1:member-1"])

	// thumbs change no finding, write no event, and clear no shared page copy
	expect(fakeTables.storedFindings[0]?.status).toBe("open")
	expect(toInspectionFindingWrites()).toEqual({ updates: [], events: [] })
	expect(fakeTables.clearedTopicIds).toEqual([])
})

test("a note saves with the thumbs, a thumb without one keeps it, an empty one clears it, and a clear drops it", async () => {
	fakeTables.storedFindings = [toStoredFinding("finding-1")]

	// member-1 rates it up with a note, then down without one, and the note stays
	const [, notedBody] = await rateFinding("member-1", "finding-1", "up", "The batch read already exists.")
	const [, downBody] = await rateFinding("member-1", "finding-1", "down")
	expect([notedBody.finding?.ratingNote, downBody.finding?.ratingNote]).toEqual([
		"The batch read already exists.",
		"The batch read already exists.",
	])

	// an empty note clears it, and a cleared vote drops the thumbs and the note
	const [, emptyBody] = await rateFinding("member-1", "finding-1", "down", "")
	const [, clearBody] = await rateFinding("member-1", "finding-1", null)
	expect([emptyBody.finding?.ratingNote, clearBody.finding?.rating, clearBody.finding?.ratingNote]).toEqual([
		null,
		null,
		null,
	])

	// a note past the limit is a bad request
	const [longStatus] = await rateFinding("member-1", "finding-1", "up", "x".repeat(FINDING_RATING_NOTE_LIMIT + 1))
	expect(longStatus).toBe(400)
})

test("thumbs from a visitor, on a hidden Topic, on another Topic's finding, or of another value write nothing", async () => {
	fakeTables.storedFindings = [toStoredFinding("finding-1")]

	// a visitor is unauthorized, a hidden Topic and a finding the Topic does not hold are not found
	const [visitorStatus] = await rateFinding(null, "finding-1", "up")
	const [otherUserStatus] = await rateFinding("other-user-1", "finding-1", "up")
	const [missingStatus] = await rateFinding("member-1", "finding-of-another-topic", "up")
	expect([visitorStatus, otherUserStatus, missingStatus]).toEqual([401, 404, 404])

	// a rating that is neither up, down, nor null is a bad request
	const [badStatus] = await rateFinding("member-1", "finding-1", "sideways" as never)
	expect(badStatus).toBe(400)

	// no thumbs were written or cleared
	const ratingWrites = fakeTables.sentQueries.filter(({ text }) =>
		/^(insert into|delete from) "inspection_finding_ratings"/.test(text),
	)
	expect(ratingWrites).toEqual([])
	expect(fakeTables.storedRatings.size).toBe(0)
})

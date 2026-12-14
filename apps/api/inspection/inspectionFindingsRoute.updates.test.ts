// the Inspection Findings routes' updates: mark fixed, dismiss, and restore allow and reject each status by the delta's
// table under the Topic's row lock, a user who may view and not update gets 403 with nothing written, and a change clears
// the Topic's shared page copies while a rejection clears nothing
import { afterEach, beforeEach, expect, test } from "bun:test"
import type { InspectionDismissalReason, InspectionFindingStatus } from "@carlnotes/contracts/inspectionFindings"
import { type SentQuery, toPlainSentValue } from "@carlnotes/db/connectionPoolStub"
import {
	fakeTables,
	LATEST_SUCCEEDED_COMMIT_SHA,
	restoreInspectionFindingsRoute,
	stubInspectionFindingsRoute,
	toInspectionFindingWrites,
	toStoredFinding,
	updateInspectionFinding,
} from "./inspectionFindingsRouteTestFixtures"

// empty fake tables, a Topic that each user but other-user-1 may view, and the cleared page copies recorded
beforeEach(stubInspectionFindingsRoute)

// put the pool and the spies back
afterEach(restoreInspectionFindingsRoute)

// each action from each status: the response status, the status after, and the event written
const TRANSITIONS: {
	action: "mark-fixed" | "dismiss" | "restore"
	from: InspectionFindingStatus
	fromReason?: InspectionDismissalReason
	reason?: InspectionDismissalReason
	expected: [number, InspectionFindingStatus, string | null]
}[] = [
	{ action: "mark-fixed", from: "open", expected: [200, "fixedUnverified", "markedFixed"] },
	{ action: "mark-fixed", from: "reopened", expected: [200, "fixedUnverified", "markedFixed"] },
	{ action: "mark-fixed", from: "fixedUnverified", expected: [200, "fixedUnverified", null] },
	{ action: "mark-fixed", from: "fixed", expected: [409, "fixed", null] },
	{ action: "mark-fixed", from: "dismissed", fromReason: "wontFix", expected: [409, "dismissed", null] },
	{ action: "dismiss", from: "open", reason: "falsePositive", expected: [200, "dismissed", "dismissed"] },
	{ action: "dismiss", from: "reopened", reason: "wontFix", expected: [200, "dismissed", "dismissed"] },
	{ action: "dismiss", from: "fixedUnverified", reason: "wontFix", expected: [200, "dismissed", "dismissed"] },
	{ action: "dismiss", from: "fixed", reason: "wontFix", expected: [409, "fixed", null] },
	{
		action: "dismiss",
		from: "dismissed",
		fromReason: "wontFix",
		reason: "wontFix",
		expected: [200, "dismissed", null],
	},
	{
		action: "dismiss",
		from: "dismissed",
		fromReason: "falsePositive",
		reason: "wontFix",
		expected: [200, "dismissed", "dismissed"],
	},
	{ action: "restore", from: "dismissed", fromReason: "falsePositive", expected: [200, "open", "restored"] },
	{ action: "restore", from: "fixedUnverified", expected: [200, "open", "restored"] },
	{ action: "restore", from: "open", expected: [409, "open", null] },
	{ action: "restore", from: "reopened", expected: [409, "reopened", null] },
	{ action: "restore", from: "fixed", expected: [409, "fixed", null] },
]

test("mark fixed, dismiss, and restore allow and reject each status by the delta's table", async () => {
	for (const { action, from, fromReason, reason, expected } of TRANSITIONS) {
		// one finding at the status, and the writes of this action alone
		fakeTables.storedFindings = [
			toStoredFinding("finding-1", { status: from, issueDismissalReason: fromReason ?? null }),
		]
		fakeTables.sentQueries.length = 0
		fakeTables.clearedTopicIds = []
		const [status, body] = await updateInspectionFinding("member-1", "finding-1", action, reason)

		// the response status, the stored status, and one event only for a change
		const [expectedStatus, expectedFindingStatus, expectedEventKind] = expected
		const transitionName = `${action} from ${from}`
		expect([transitionName, status]).toEqual([transitionName, expectedStatus])
		expect(fakeTables.storedFindings[0]?.status).toBe(expectedFindingStatus)
		const { events } = toInspectionFindingWrites()
		expect([transitionName, events.length]).toEqual([transitionName, expectedEventKind ? 1 : 0])

		// a change's event names the user, the latest succeeded commit, and a dismissal's reason, and clears the copies
		if (expectedEventKind) {
			expect(events[0]?.values).toEqual(
				expect.arrayContaining(["finding-1", expectedEventKind, "member-1", LATEST_SUCCEEDED_COMMIT_SHA]),
			)
			expect(events[0]?.values.map(toPlainSentValue)).toContain(action === "dismiss" ? reason : null)
			expect(fakeTables.clearedTopicIds).toEqual(["topic-1"])
		} else {
			expect(fakeTables.clearedTopicIds).toEqual([])
		}

		// an accepted action returns the finding, and a rejected one names its status
		if (status === 200) {
			expect(body.finding?.status).toBe(expectedFindingStatus)
		} else {
			expect(body.findingStatus).toBe(from)
		}
	}
})

test("a dismissal with no reason or another reason is rejected and changes nothing", async () => {
	fakeTables.storedFindings = [toStoredFinding("finding-1")]
	const [noReasonStatus] = await updateInspectionFinding("member-1", "finding-1", "dismiss")
	const [otherReasonStatus] = await updateInspectionFinding("member-1", "finding-1", "dismiss", "boring" as never)
	expect([noReasonStatus, otherReasonStatus]).toEqual([400, 400])
	expect(fakeTables.storedFindings[0]?.status).toBe("open")
	expect(toInspectionFindingWrites()).toEqual({ updates: [], events: [] })
})

test("a user who may view and not update gets 403 with nothing written and nothing cleared", async () => {
	// a member of a Team the Topic is only shared into, and a subscriber on no team
	fakeTables.storedFindings = [toStoredFinding("finding-1")]
	for (const userId of ["shared-1", "subscriber-1"]) {
		const [status] = await updateInspectionFinding(userId, "finding-1", "dismiss", "falsePositive")
		expect([userId, status]).toEqual([userId, 403])
	}

	// the finding as it was, with no write and no cleared copy
	expect(fakeTables.storedFindings[0]?.status).toBe("open")
	expect(toInspectionFindingWrites()).toEqual({ updates: [], events: [] })
	expect(fakeTables.clearedTopicIds).toEqual([])
})

test("an update takes the Topic's row lock for no key update before it reads the finding", async () => {
	fakeTables.storedFindings = [toStoredFinding("finding-1")]
	await updateInspectionFinding("owner-1", "finding-1", "mark-fixed")

	// the lock comes first, then the finding's state, then the write
	const lockIndex = fakeTables.sentQueries.findIndex(
		({ text }) => text.includes('from "topics"') && text.endsWith("for no key update"),
	)
	const findingReadIndex = fakeTables.sentQueries.findIndex(({ text }) =>
		text.startsWith('select "status", "dismissal_reason"'),
	)
	const { updates } = toInspectionFindingWrites()
	expect(lockIndex).toBeGreaterThanOrEqual(0)
	expect(findingReadIndex).toBeGreaterThan(lockIndex)
	expect(fakeTables.sentQueries.indexOf(updates[0] as SentQuery)).toBeGreaterThan(findingReadIndex)
})

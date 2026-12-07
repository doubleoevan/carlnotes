// spend reservation tests over the fake Redis server: the soft budget that lets a call with budget left start, the
// rejection of a second call while the first holds the rest, a release once the spend row is written, an expiry after a
// crash, and the fallback while Redis is down
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as quotas from "@carlnotes/db/quotas"
import * as recordedSpend from "@carlnotes/db/recordedSpend"
import { readAndResetRedisGauges } from "@carlnotes/db/redis"
import { restoreRedisClient } from "@carlnotes/db/redisClientStub"
import { type FakeRedisServer, startFakeRedisStore } from "@carlnotes/db/redisFakeServer"
import {
	INSPECTION_RECORDING_RESERVATION_MS,
	loadUnreservedBudgetCents,
	releaseUserSpendReservation,
	replaceUserSpendReservation,
	reserveUserSpend,
	reserveWholeUserSpend,
} from "./spendReservations"

// the user's one dollar budget, and the chat spend their spend rows record so far
const BUDGET_CENTS = 100
let recordedChatDollars = 0

// the fake server that each test's store talks to, the user's access row and recorded spend, and a quiet console
let fakeRedisServer: FakeRedisServer
beforeEach(() => {
	fakeRedisServer = startFakeRedisStore().fakeRedisServer
	recordedChatDollars = 0.4
	spyOn(quotas, "loadUserAccess").mockResolvedValue({ isAdmin: false, plan: "free", budgetOverrideCents: BUDGET_CENTS })
	spyOn(recordedSpend, "monthlySpendDollars").mockImplementation(async () => ({
		scanDollars: 0,
		chatDollars: recordedChatDollars,
		podcastEpisodeDollars: 0,
		personalSourcesDollars: 0,
		topicImageDollars: 0,
		inspectionDollars: 0,
		otherDollars: 0,
		platformDollars: 0,
	}))
	spyOn(console, "error").mockImplementation(() => {})
})

// restore every spy and the store's own client after each test
afterEach(() => {
	mock.restore()
	restoreRedisClient()
})

// reserve a chat turn's largest cost for user-1
function reserveChatTurn(maxDollars: number): ReturnType<typeof reserveUserSpend> {
	return reserveUserSpend({ userId: "user-1", kind: "chatTurn", maxDollars })
}

// sixty cents remain, so a turn whose largest cost is five dollars still starts: a user with budget left is never
// rejected
test("a call starts with budget left even if its largest cost would pass the budget", async () => {
	expect(await reserveChatTurn(5)).not.toBe("rejected")
})

// a running turn whose reservation took the rest of the budget rejects the next turn until it releases
test("a second call is rejected while the first holds the rest of the budget", async () => {
	// the first turn reserves more than the sixty cents that remain, so a second turn finds the budget taken
	const firstReservation = await reserveChatTurn(0.74)
	if (firstReservation === "rejected") {
		throw new Error("the first turn was rejected")
	}
	expect(await reserveChatTurn(0.74)).toBe("rejected")

	// the first turn ends at three cents and releases, and the next turn starts
	recordedChatDollars += 0.03
	await firstReservation.release()
	expect(await reserveChatTurn(0.74)).not.toBe("rejected")
})

// a spoken part speaks a reply whose turn already holds the rest of the budget, so only recorded spend rejects it
test("a spoken part starts while the user's own turn holds the rest of the budget", async () => {
	// the turn's reservation takes everything that remains, so another turn is rejected
	expect(await reserveChatTurn(0.74)).not.toBe("rejected")
	expect(await reserveChatTurn(0.74)).toBe("rejected")

	// the spoken parts of its reply still start, and a spent budget rejects them
	const speakPart = (): ReturnType<typeof reserveUserSpend> =>
		reserveUserSpend({ userId: "user-1", kind: "speech", maxDollars: 0.05 })
	expect(await speakPart()).not.toBe("rejected")
	recordedChatDollars = 1
	expect(await speakPart()).toBe("rejected")
})

// five turns racing on any replica start while the open reservations are below the sixty cents that remain, so what
// they hold passes the budget by less than one turn's largest cost
test("concurrent calls pass the budget by less than one call's largest cost", async () => {
	const reservations = await Promise.all([0.25, 0.25, 0.25, 0.25, 0.25].map(reserveChatTurn))
	const reservedCount = reservations.filter((reservation) => reservation !== "rejected").length
	expect(reservedCount).toBe(3)
	expect(reservedCount * 0.25 - 0.6).toBeLessThan(0.25)
})

// a turn that reserved its maximum and cost a quarter of it leaves the remaining budget lower by its actual cost alone
test("settling returns the difference between the maximum and the actual cost", async () => {
	// the turn reserves all sixty cents that remain, so nothing else starts while it runs
	const reservation = await reserveChatTurn(0.6)
	if (reservation === "rejected") {
		throw new Error("the turn was rejected")
	}
	expect(await reserveChatTurn(0.01)).toBe("rejected")

	// the turn ends at fifteen cents: its spend row is written, then its reservation released
	recordedChatDollars += 0.15
	await reservation.release()

	// forty-five cents remain, exactly the budget less the recorded spend: reservations start until they reach it
	expect(await reserveChatTurn(0.44)).not.toBe("rejected")
	expect(await reserveChatTurn(0.01)).not.toBe("rejected")
	expect(await reserveChatTurn(0.01)).toBe("rejected")
})

// a process that dies holding a reservation stops holding the budget once the turn's longest run has passed
test("an unsettled reservation expires on its own", async () => {
	// a turn reserves everything that remains and is never released
	expect(await reserveChatTurn(0.6)).not.toBe("rejected")
	expect(await reserveChatTurn(0.6)).toBe("rejected")

	// past the chat turn's longest run and its margin, the next turn starts again
	const now = Date.now()
	spyOn(Date, "now").mockReturnValue(now + 16 * 60 * 1000 + 1)
	expect(await reserveChatTurn(0.6)).not.toBe("rejected")
})

// a user whose recorded spend has reached the budget is rejected, whatever the call's largest cost
test("a spent budget rejects every call", async () => {
	recordedChatDollars = 1
	expect(await reserveChatTurn(0.01)).toBe("rejected")
})

// with Redis down, a user under budget is allowed whatever the call's maximum, a spent budget is rejected, and each
// outage counts on the minute line
test("Redis down allows a call under today's check of recorded spend against the budget", async () => {
	// the reservation cannot run, so a call runs unreserved
	readAndResetRedisGauges()
	fakeRedisServer.isCommandFailing = true
	const reservation = await reserveChatTurn(5)
	expect(reservation).not.toBe("rejected")
	expect(readAndResetRedisGauges().errorCount).toBe(1)

	// a spent budget is rejected, as it is today
	recordedChatDollars = 1
	expect(await reserveChatTurn(0.01)).toBe("rejected")
})

// an Enterprise owner's 25000 cent budget with nothing spent, for the held reservation tests
function useEnterpriseBudget(budgetCents = 25_000): void {
	spyOn(quotas, "loadUserAccess").mockResolvedValue({
		isAdmin: false,
		plan: "enterprise",
		budgetOverrideCents: budgetCents,
	})
	recordedChatDollars = 0
}

// an Inspection reserves the whole of what is left, and a second on one budget is rejected
test("an Inspection reserves whole, and a second Inspection on one budget is rejected", async () => {
	// 52,500 cents fit with room on a $600 budget, and 7,500 cents are left
	useEnterpriseBudget(60_000)
	const inspectionReservation = { userId: "user-1", kind: "inspection", maxDollars: 525 } as const
	expect(await reserveWholeUserSpend({ ...inspectionReservation, reservationId: "inspection-1" })).toBe("reserved")
	expect(await loadUnreservedBudgetCents("user-1")).toBe(7500)
	await releaseUserSpendReservation({ userId: "user-1", reservationId: "inspection-1" })

	// the whole 25,000 left on the Enterprise budget is reserved, and the second start's 25,000 do not fit
	useEnterpriseBudget()
	const enterpriseReservation = { userId: "user-1", kind: "inspection", maxDollars: 250 } as const
	expect(await reserveWholeUserSpend({ ...enterpriseReservation, reservationId: "inspection-2" })).toBe("reserved")
	expect(await reserveWholeUserSpend({ ...enterpriseReservation, reservationId: "inspection-3" })).toBe("rejected")
	expect(await loadUnreservedBudgetCents("user-1")).toBe(0)
})

// a whole reservation that does not fit is rejected with budget left, and a chat turn keeps the soft limit
test("an Inspection is rejected if its whole amount does not fit, and a chat turn keeps its soft limit", async () => {
	// 1800 cents left, 1500 of them held by an Inspection, leave 300 for a 600 cent Inspection
	useEnterpriseBudget(1800)
	await reserveWholeUserSpend({ userId: "user-1", kind: "inspection", reservationId: "inspection-1", maxDollars: 15 })
	const secondReservation = {
		userId: "user-1",
		kind: "inspection",
		reservationId: "inspection-2",
		maxDollars: 6,
	} as const
	expect(await reserveWholeUserSpend(secondReservation)).toBe("rejected")

	// with 60 cents left and nothing open, a chat turn of 74 cents still reserves
	await releaseUserSpendReservation({ userId: "user-1", reservationId: "inspection-1" })
	useEnterpriseBudget(60)
	expect(await reserveChatTurn(0.74)).not.toBe("rejected")
})

// a checkpoint write moves a step's cost from reserved to spent in one step, so nothing counts twice
test("a replacement moves a recorded cost from reserved to spent, and the total held stays the same", async () => {
	// 25,000 reserved, then 960 recorded: the reservation is replaced by 24,040 and the owner is down 25,000 in all
	useEnterpriseBudget()
	const reservation = { userId: "user-1", kind: "inspection", reservationId: "inspection-1" } as const
	await reserveWholeUserSpend({ ...reservation, maxDollars: 250 })
	recordedChatDollars = 9.6
	await replaceUserSpendReservation({ ...reservation, maxDollars: 240.4 })
	expect(await loadUnreservedBudgetCents("user-1")).toBe(0)

	// once the row records 9,100 and the stage is written, 15,900 stay held, not 25,000 more
	recordedChatDollars = 91
	await replaceUserSpendReservation({ ...reservation, maxDollars: 159 })
	expect(await loadUnreservedBudgetCents("user-1")).toBe(0)
})

// from the recording stage on, 1,500 cents are held for 12 hours from each renewal
test("1,500 cents are held through long waits at the recording stage, and gone 12 hours after the last renewal", async () => {
	// the recording stage holds 1,500 cents with a 12 hour expiry
	useEnterpriseBudget()
	const now = Date.now()
	const recordingReservation = {
		userId: "user-1",
		kind: "inspection",
		reservationId: "inspection-1",
		maxDollars: 15,
		expiryMs: INSPECTION_RECORDING_RESERVATION_MS,
	} as const
	await replaceUserSpendReservation(recordingReservation)

	// five hours later it is still held, and a renewal every 15 minutes keeps it through 14 hours
	const dateSpy = spyOn(Date, "now").mockReturnValue(now + 5 * 60 * 60 * 1000)
	expect(await loadUnreservedBudgetCents("user-1")).toBe(23_500)
	dateSpy.mockReturnValue(now + 14 * 60 * 60 * 1000)
	await replaceUserSpendReservation(recordingReservation)
	expect(await loadUnreservedBudgetCents("user-1")).toBe(23_500)

	// 12 hours after the last renewal it is gone
	dateSpy.mockReturnValue(now + 26 * 60 * 60 * 1000 + 1)
	expect(await loadUnreservedBudgetCents("user-1")).toBe(25_000)
})

// a release ends the reservation, whatever ended the Inspection
test("a release ends a held reservation", async () => {
	useEnterpriseBudget()
	await reserveWholeUserSpend({ userId: "user-1", kind: "inspection", reservationId: "inspection-1", maxDollars: 25 })
	expect(await loadUnreservedBudgetCents("user-1")).toBe(22_500)
	await releaseUserSpendReservation({ userId: "user-1", reservationId: "inspection-1" })
	expect(await loadUnreservedBudgetCents("user-1")).toBe(25_000)
})

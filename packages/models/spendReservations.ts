// a user's spend reservations: a model call's largest cost held against the monthly budget while the call runs, in a
// Redis sorted set that every replica reads. the budget is a soft limit: a call starts while the recorded spend and the
// open reservations are below it, so the month can pass the budget by about one call's largest cost. if Redis cannot
// run a reservation, the call falls back to the check of recorded spend against the budget
import { userBudgetCents } from "@carlnotes/contracts/plans"
import { loadUserAccess } from "@carlnotes/db/quotas"
import { monthlySpendDollars, toSpendCents } from "@carlnotes/db/recordedSpend"
import { runWithRedis } from "@carlnotes/db/redis"

// the kinds of call that reserve: a chat turn, the suggested reply after one, a spoken question's transcription, one
// spoken part of a reply, a Personal sources summary, an updates recap, a topic memory update, and a paid call with no
// model in it, such as a page fetch or a search
export type SpendReservationKind =
	// the chat's calls
	| "chatTurn"
	| "suggestedReply"
	| "transcription"
	| "speech"
	| "recentUpdatesVideo"
	// the calls outside the chat
	| "personalSourcesContext"
	| "updatesRecap"
	| "skillEntries"
	| "topicMemories"
	| "paidCall"
	// an Inspection, held whole by an id of its own across the activities that spend it
	| "inspection"

// how long each kind's reservation lasts if nothing releases it: the call's longest run plus a minute
const RESERVATION_MS_BY_KIND: Record<SpendReservationKind, number> = {
	personalSourcesContext: 6 * 60 * 1000,
	skillEntries: 6 * 60 * 1000,
	topicMemories: 6 * 60 * 1000,
	updatesRecap: 2 * 60 * 1000,
	paidCall: 2 * 60 * 1000,
	chatTurn: 16 * 60 * 1000,
	suggestedReply: 60 * 1000,
	transcription: 6 * 60 * 1000,
	speech: 6 * 60 * 1000,
	recentUpdatesVideo: 6 * 60 * 1000,
	// an Inspection's finding pass renews its reservation at each checkpoint write, and from the recording stage on the
	// reservation lasts 12 hours, which each stage write and each 15 minute ask renews
	inspection: 3 * 60 * 60 * 1000,
}

// how long an Inspection's reservation lasts from its recording stage on
export const INSPECTION_RECORDING_RESERVATION_MS = 12 * 60 * 60 * 1000

// a script that removes every reservation whose member starts with an id, then adds the member that replaces them if
// one is given, and sets the key to expire with its latest member. its arguments: the id with its colon, the new
// member's expiry, and the new member, empty for a release
const REPLACE_SPEND_SCRIPT = [
	"local held = false",
	"for _, member in ipairs(redis.call('ZRANGE', KEYS[1], 0, -1)) do",
	"  if string.sub(member, 1, string.len(ARGV[1])) == ARGV[1] then held = true; redis.call('ZREM', KEYS[1], member) end",
	"end",
	"if ARGV[3] == '' then return 1 end",
	"if ARGV[4] == 'held' and not held then return 0 end",
	"redis.call('ZADD', KEYS[1], ARGV[2], ARGV[3])",
	"local latestMember = redis.call('ZRANGE', KEYS[1], -1, -1, 'WITHSCORES')",
	"redis.call('PEXPIREAT', KEYS[1], latestMember[2])",
	"return 1",
].join("\n")

// a script that removes the expired reservations, sums the open ones, and adds the new one if the open ones are below
// the remaining budget, whatever the new one holds. each member is "<id>:<dollars>", scored by when it expires, and the
// key expires with its latest member. the reply is 1 if the reservation was added and 0 if the budget was taken
const RESERVE_SPEND_SCRIPT = [
	"redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])",
	// treat an identical reservation as held after a lost acknowledgement.
	"if redis.call('ZSCORE', KEYS[1], ARGV[4]) then return 1 end",
	"local openDollars = 0",
	"for _, member in ipairs(redis.call('ZRANGE', KEYS[1], 0, -1)) do",
	"  openDollars = openDollars + tonumber(string.match(member, ':([^:]+)$'))",
	"end",
	"if openDollars >= tonumber(ARGV[2]) then return 0 end",
	"redis.call('ZADD', KEYS[1], ARGV[3], ARGV[4])",
	"local latestMember = redis.call('ZRANGE', KEYS[1], -1, -1, 'WITHSCORES')",
	"redis.call('PEXPIREAT', KEYS[1], latestMember[2])",
	"return 1",
].join("\n")

// one call's reservation, released once the call's spend row is written or the call fails
export type SpendReservation = { release: () => Promise<void> }

// the user to reserve for, the kind of call, and the call's largest cost
export type ReserveUserSpendOptions = { userId: string; kind: SpendReservationKind; maxDollars: number }

// a reservation held whole by an id of its own: an Inspection's
type HeldReservationKind = Extract<SpendReservationKind, "inspection">

// a held reservation's owner, its kind and id, its amount, and how long it lasts, the kind's expiry if left out
export type HeldReservationOptions = {
	userId: string
	kind: HeldReservationKind
	reservationId: string
	maxDollars: number
	expiryMs?: number
}

/**
 * Reserves a call's largest cost against the user's monthly budget if the recorded spend and every open reservation are
 * below it, even if the call's largest cost would take the month past it, and returns "rejected" otherwise. A running
 * call therefore rejects the next until it releases, if its reservation took the rest of the budget. A spoken part is
 * rejected by recorded spend alone. If Redis cannot run the reservation, a call under budget runs.
 */
export async function reserveUserSpend({
	userId,
	kind,
	maxDollars,
}: ReserveUserSpendOptions): Promise<SpendReservation | "rejected"> {
	// what remains of the budget after the recorded spend, rounded to cents as every budget check rounds it.
	// a spent budget rejects every kind of call
	const remainingDollars = await loadRemainingDollars(userId)
	if (remainingDollars <= 0) {
		return "rejected"
	}

	// reserve the call's largest cost under a member of its own that expires with the kind's longest run
	const key = toReservationsKey(userId)
	const member = `${crypto.randomUUID()}:${maxDollars.toFixed(6)}`
	const now = Date.now()
	const expiresAt = now + RESERVATION_MS_BY_KIND[kind]

	// a spoken part speaks a reply whose chat turn already holds a reservation, often while that turn still streams, so
	// the open reservations never reject it. the script's arguments: now, the open dollars that reject the call, the
	// expiry, and the member
	const rejectingOpenDollars = kind === "speech" ? Number.MAX_SAFE_INTEGER : remainingDollars
	const scriptArguments = [String(now), rejectingOpenDollars.toFixed(6), String(expiresAt), member]
	const scriptReply = await runWithRedis("reserveUserSpend", (client) =>
		client.send("EVAL", [RESERVE_SPEND_SCRIPT, "1", key, ...scriptArguments]),
	)

	// the script rejects a call once the open reservations reach what remains of the budget. the reply may arrive as an
	// integer or a big integer
	const reserveOutcome = Number(scriptReply)
	if (reserveOutcome === 0 && scriptReply !== null) {
		return "rejected"
	}

	// a reserved call, and one whose script failed and runs under the recorded spend alone, both release the member.
	// a script that timed out may still have added it
	return { release: () => releaseReservation(key, member) }
}

/**
 * Reserves an authorized Inspection in full when the monthly Budget is advisory.
 * Checks the remaining balance for other holds.
 */
export async function reserveWholeUserSpend({
	userId,
	kind,
	reservationId,
	maxDollars,
	isSoftBudget,
}: Omit<HeldReservationOptions, "expiryMs"> & { isSoftBudget?: boolean }): Promise<"reserved" | "rejected"> {
	// Account for the full authorized Inspection hold even when it crosses the monthly Budget.
	if (isSoftBudget && kind === "inspection") {
		await replaceUserSpendReservation({ userId, kind, reservationId, maxDollars })
		return "reserved"
	}
	// a spent budget, and an amount past the remaining budget, are rejected before Redis is asked
	const remainingDollars = await loadRemainingDollars(userId)
	if (remainingDollars <= 0 || maxDollars > remainingDollars) {
		return "rejected"
	}

	// the script rejects once the open reservations reach the remaining budget less this amount, a millionth of a dollar
	// above it, so an amount that fits exactly is reserved
	const now = Date.now()
	const rejectingOpenDollars = remainingDollars - maxDollars + 0.000001
	const member = toHeldMember(reservationId, maxDollars)
	const scriptArguments = [
		String(now),
		rejectingOpenDollars.toFixed(6),
		String(now + RESERVATION_MS_BY_KIND[kind]),
		member,
	]
	const scriptReply = await runWithRedis("reserveWholeUserSpend", (client) =>
		client.send("EVAL", [RESERVE_SPEND_SCRIPT, "1", toReservationsKey(userId), ...scriptArguments]),
	)
	return Number(scriptReply) === 0 && scriptReply !== null ? "rejected" : "reserved"
}

/**
 * Replaces a held reservation by one of a new amount and expiry, with no check against the budget, because the amount
 * it replaces was already held. A Redis that cannot run it leaves the reservation to expire.
 */
export async function replaceUserSpendReservation({
	userId,
	kind,
	reservationId,
	maxDollars,
	expiryMs = RESERVATION_MS_BY_KIND[kind],
	onlyIfHeld = false,
}: HeldReservationOptions & { onlyIfHeld?: boolean }): Promise<void> {
	// the replacing member, scored by when it expires
	const scriptArguments = [
		`${reservationId}:`,
		String(Date.now() + expiryMs),
		toHeldMember(reservationId, maxDollars),
		onlyIfHeld ? "held" : "renew",
	]
	await runWithRedis("replaceUserSpend", (client) =>
		client.send("EVAL", [REPLACE_SPEND_SCRIPT, "1", toReservationsKey(userId), ...scriptArguments]),
	)
}

/**
 * Releases a held reservation by its id. A Redis that cannot run it leaves the reservation to expire.
 */
export async function releaseUserSpendReservation({
	userId,
	reservationId,
}: Pick<HeldReservationOptions, "userId" | "reservationId">): Promise<void> {
	await runWithRedis("releaseUserSpend", (client) =>
		client.send("EVAL", [REPLACE_SPEND_SCRIPT, "1", toReservationsKey(userId), `${reservationId}:`, "0", ""]),
	)
}

/**
 * Returns the user's remaining budget less every open reservation, in cents, which a start gate compares with an
 * estimate. If Redis cannot read the reservations, the remaining budget alone.
 */
export async function loadUnreservedBudgetCents(userId: string): Promise<number> {
	// the open reservations' members, each "<id>:<dollars>", leaving out the expired
	const [remainingDollars, openMembers] = await Promise.all([
		loadRemainingDollars(userId),
		runWithRedis("loadUserReservations", (client) =>
			client.send("ZRANGEBYSCORE", [toReservationsKey(userId), String(Date.now()), "+inf"]),
		),
	])

	// sum the open dollars and subtract them, rounded down to a whole cent so that a reservation of the result always
	// fits. the cents are taken at the cost columns' six decimals first, so that a float's last digit never drops a cent
	const openDollars = (Array.isArray(openMembers) ? openMembers : []).reduce(
		(sum: number, member: unknown) => sum + Number(String(member).split(":").at(-1)),
		0,
	)
	return Math.floor(Number(((remainingDollars - openDollars) * 100).toFixed(4)))
}

/**
 * Returns a rejection handler for a call that fails before the code that releases its reservation runs: it releases
 * the reservation, if there is one, then throws the error again.
 */
export function toReleaseOnFailure(reservation: SpendReservation | null): (error: unknown) => Promise<never> {
	return async (error) => {
		await reservation?.release()
		throw error
	}
}

// the budget less the month's recorded spend, in dollars
async function loadRemainingDollars(userId: string): Promise<number> {
	const [userAccess, monthlySpend] = await Promise.all([loadUserAccess(userId), monthlySpendDollars(userId)])
	return (userBudgetCents(userAccess) - toSpendCents(monthlySpend)) / 100
}

// remove one reservation. a removal that Redis could not run leaves the reservation to expire
async function releaseReservation(key: string, member: string): Promise<void> {
	await runWithRedis("releaseUserSpend", (client) => client.send("ZREM", [key, member]))
}

// a held reservation's member: its id and its amount
function toHeldMember(reservationId: string, maxDollars: number): string {
	return `${reservationId}:${maxDollars.toFixed(6)}`
}

// the sorted set that holds one user's reservations
function toReservationsKey(userId: string): string {
	return `spend-reservations:${userId}`
}

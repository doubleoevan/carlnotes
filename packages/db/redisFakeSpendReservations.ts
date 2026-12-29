// the spend reservation commands for the two Redis test fakes, over their shared map. a sorted set is stored as a JSON
// array of its members and their scores

// one sorted set member and its score
type ScoredMember = [member: string, score: number]

/**
 * Runs a spend reservation command on the fake's map and returns its reply, or undefined for a command it does not
 * handle.
 */
export function runFakeSpendReservationCommand(
	storedValueByKey: Map<string, string>,
	command: string,
	commandArguments: string[],
): unknown {
	// share Dashboard spending between the scheduled workflow and rebuilds
	if (command === "EVAL" && commandArguments[0]?.includes("platformFinished")) {
		return runDashboardBudget(storedValueByKey, commandArguments)
	}
	// the reserve script removes the expired members, then adds the new one if the open ones are below the remaining
	// budget
	const [script = "", , scriptKey = "", now = "0", remainingDollars = "0", expiresAt = "0", newMember = ""] =
		commandArguments
	if (command === "EVAL" && script.includes("ZREMRANGEBYSCORE")) {
		const openMembers = readScoredMembers(storedValueByKey, scriptKey).filter(([, score]) => score > Number(now))
		const openDollars = openMembers.reduce((sum, [member]) => sum + Number(member.split(":").at(-1)), 0)
		const isBudgetLeft = openDollars < Number(remainingDollars)

		// keep the open members, with the new one if budget was left
		storedValueByKey.set(
			scriptKey,
			JSON.stringify(isBudgetLeft ? [...openMembers, [newMember, Number(expiresAt)]] : openMembers),
		)
		return isBudgetLeft ? 1 : 0
	}

	// the replace script removes the members of one id, then adds the member that replaces them if one is given
	if (command === "EVAL" && script.includes("string.sub")) {
		const [, , , idPrefix = "", replacingExpiresAt = "0", replacingMember = ""] = commandArguments
		const keptMembers = readScoredMembers(storedValueByKey, scriptKey).filter(
			([member]) => !member.startsWith(idPrefix),
		)
		const replacedMembers: ScoredMember[] = replacingMember ? [[replacingMember, Number(replacingExpiresAt)]] : []
		storedValueByKey.set(scriptKey, JSON.stringify([...keptMembers, ...replacedMembers]))
		return 1
	}

	// a range read returns the members that expire after its lowest score
	const [key = "", member = ""] = commandArguments
	if (command === "ZRANGEBYSCORE") {
		const [, lowestScore = "0"] = commandArguments
		const scoredMembers = readScoredMembers(storedValueByKey, key)
		return scoredMembers.filter(([, score]) => score >= Number(lowestScore)).map(([scoredMember]) => scoredMember)
	}

	// a removal drops the member and returns how many it dropped
	if (command === "ZREM") {
		const scoredMembers = readScoredMembers(storedValueByKey, key)
		const keptMembers = scoredMembers.filter(([scoredMember]) => scoredMember !== member)
		storedValueByKey.set(key, JSON.stringify(keptMembers))
		return scoredMembers.length - keptMembers.length
	}

	// any other command is not a spend reservation command
	return undefined
}

// a sorted set's members with their scores, empty for a missing key
function readScoredMembers(storedValueByKey: Map<string, string>, key: string): ScoredMember[] {
	const storedValue = storedValueByKey.get(key)
	return storedValue ? (JSON.parse(storedValue) as ScoredMember[]) : []
}

// mirror the atomic reservation and single-use refund for both Redis fakes
function runDashboardBudget(storedValues: Map<string, string>, commandArguments: string[]): number {
	const [
		,
		,
		budgetKey = "",
		budgetAction,
		reservationId = "",
		amountMicrodollars = "0",
		dailyLimitMicrodollars = "0",
		subjectKey = "",
		subjectAttemptLimit = "0",
	] = commandArguments
	// require the once-a-day initializer after a cache miss
	if (!storedValues.has(budgetKey) && commandArguments[10] !== "initialize") {
		return -2
	}
	const dashboardBudget: Record<string, number> = JSON.parse(storedValues.get(budgetKey) ?? "{}")
	const totalMicrodollars = dashboardBudget.microdollars ?? 0
	// handle reservations apart from refunds and the scheduled build
	if (budgetAction === "reserve") {
		const reservationReply = reserveDashboardCost(
			dashboardBudget,
			subjectKey,
			totalMicrodollars,
			Number(amountMicrodollars),
			Number(dailyLimitMicrodollars),
			Number(subjectAttemptLimit),
		)
		if (reservationReply !== 1) {
			return reservationReply
		}
		dashboardBudget[reservationId] = Number(amountMicrodollars)
	} else if (budgetAction === "settle") {
		// refund the unused amount only once
		const reservedMicrodollars = dashboardBudget[reservationId]
		if (!reservedMicrodollars) {
			return 0
		}
		dashboardBudget.microdollars = totalMicrodollars - reservedMicrodollars + Number(amountMicrodollars)
		delete dashboardBudget[reservationId]
	} else {
		// open the shared budget after the public notes
		dashboardBudget.platformFinished = 1
	}
	// write back only successful operations
	storedValues.set(budgetKey, JSON.stringify(dashboardBudget))
	return 1
}

// keep denied reservations out of both totals
function reserveDashboardCost(
	dashboardBudget: Record<string, number>,
	subjectKey: string,
	totalMicrodollars: number,
	amountMicrodollars: number,
	dailyLimitMicrodollars: number,
	subjectAttemptLimit: number,
): number {
	if (
		totalMicrodollars + amountMicrodollars > dailyLimitMicrodollars ||
		(subjectKey && !dashboardBudget.platformFinished)
	) {
		return 0
	}
	// distinguish one subject's limit from the shared spending cap
	if (subjectKey && (dashboardBudget[subjectKey] ?? 0) >= subjectAttemptLimit) {
		return -1
	}
	// count both the request and the reserved amount
	if (subjectKey) {
		dashboardBudget[subjectKey] = (dashboardBudget[subjectKey] ?? 0) + 1
	}
	dashboardBudget.microdollars = totalMicrodollars + amountMicrodollars
	return 1
}

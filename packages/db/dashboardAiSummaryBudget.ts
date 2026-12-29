import type { DashboardSubject } from "@carlnotes/contracts/dashboards"
import { DAY_MS, toUtcDay } from "@carlnotes/contracts/time"
import { claimDailyJob } from "./jobLease"
import { runWithRedis } from "./redis"

const DASHBOARD_BUDGET_NAME = "dashboard-ai-summary-budget"

// reserve and settle in integer microdollars in the same hash across workers
const DASHBOARD_BUDGET_SCRIPT = `
local action, id, amount = ARGV[1], ARGV[2], tonumber(ARGV[3])
local total = tonumber(redis.call('HGET', KEYS[1], 'microdollars') or '0')
if action == 'settle' then
  local held = redis.call('HGET', KEYS[1], id)
  if not held then return 0 end
  redis.call('HDEL', KEYS[1], id)
  redis.call('HSET', KEYS[1], 'microdollars', total - tonumber(held) + amount)
  return 1
end
if redis.call('EXISTS',KEYS[1]) == 0 and ARGV[8] ~= 'initialize' then return -2 end
if action == 'open' then
  redis.call('HSET', KEYS[1], 'platformFinished', 1)
else
  if total + amount > tonumber(ARGV[4]) then return 0 end
  if ARGV[5] ~= '' then
    if redis.call('HEXISTS', KEYS[1], 'platformFinished') == 0 then return 0 end
    local attempts = tonumber(redis.call('HGET', KEYS[1], ARGV[5]) or '0')
    if attempts >= tonumber(ARGV[6]) then return -1 end
    redis.call('HSET', KEYS[1], ARGV[5], attempts + 1)
  end
  redis.call('HSET', KEYS[1], 'microdollars', total + amount, id, amount)
end
if redis.call('PTTL', KEYS[1]) < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[7]) end
return 1`

// keep the dispatch day's key on a receipt that arrives after midnight
async function updateDashboardBudget(
	utcDay: string,
	budgetAction: "open" | "reserve" | "settle",
	reservationId = "",
	amountMicrodollars = 0,
	dailyLimitMicrodollars = 0,
	subjectKey = "",
	subjectAttemptLimit = 0,
): Promise<unknown> {
	// ask Postgres only when the shared hash is missing
	const budgetKey = `${DASHBOARD_BUDGET_NAME}:${utcDay}`
	const sendBudgetCommand = (initializationMode: "" | "initialize"): Promise<unknown> =>
		runWithRedis("dashboardAiSummaryBudget", (client) =>
			client.send("EVAL", [
				DASHBOARD_BUDGET_SCRIPT,
				"1",
				budgetKey,
				budgetAction,
				reservationId,
				String(amountMicrodollars),
				String(dailyLimitMicrodollars),
				subjectKey,
				String(subjectAttemptLimit),
				String(DAY_MS),
				initializationMode,
			]),
		)
	const budgetReply = await sendBudgetCommand("")
	if (Number(budgetReply) !== -2 || subjectKey) {
		return budgetReply
	}
	// never recreate an evicted balance, even after a worker restart
	if (!(await claimDailyJob(DASHBOARD_BUDGET_NAME, utcDay))) {
		return 0
	}
	return sendBudgetCommand("initialize")
}

/**
 * Allows subject summaries after the scheduled public windows finish.
 */
export async function openSubjectDashboardBudget(lastDay: string): Promise<boolean> {
	const utcDay = toUtcDay(new Date(Date.parse(lastDay) + DAY_MS))
	return Number(await updateDashboardBudget(utcDay, "open")) === 1
}

const MICRODOLLARS_PER_DOLLAR = 1_000_000
export type SettleDashboardCost = (costDollars: number) => Promise<void>
export type DashboardAiSummaryAllowance = SettleDashboardCost | "dashboardLimitReached" | "sharedBudgetUnavailable"

/**
 * Holds a request's upper bound until its measured cost arrives, with one settlement per request.
 */
export async function reserveDashboardAiSummary({
	subject,
	maxDollars,
	dailyDollars,
	subjectAttempts,
}: {
	subject?: DashboardSubject
	maxDollars: number
	dailyDollars: number
	subjectAttempts: number
}): Promise<DashboardAiSummaryAllowance> {
	// admit a request only if the subject and shared limits both permit it
	const utcDay = toUtcDay(new Date())
	const reservationId = crypto.randomUUID()
	const subjectKey = subject ? `${subject.dashboardKind}:${subject.subjectId}` : ""
	const reservedMicrodollars = Math.ceil(maxDollars * MICRODOLLARS_PER_DOLLAR)
	const dailyLimitMicrodollars = Math.floor(dailyDollars * MICRODOLLARS_PER_DOLLAR)
	// check both limits atomically
	const reservationReply = await updateDashboardBudget(
		utcDay,
		"reserve",
		reservationId,
		reservedMicrodollars,
		dailyLimitMicrodollars,
		subjectKey,
		subjectAttempts,
	)
	if (Number(reservationReply) !== 1) {
		return Number(reservationReply) === -1 ? "dashboardLimitReached" : "sharedBudgetUnavailable"
	}

	// keep the reservation if the provider or Redis cannot confirm the charge
	return async (costDollars: number): Promise<void> => {
		const chargedMicrodollars = Math.ceil(costDollars * MICRODOLLARS_PER_DOLLAR)
		if (Number.isSafeInteger(chargedMicrodollars) && chargedMicrodollars > 0) {
			await updateDashboardBudget(utcDay, "settle", reservationId, chargedMicrodollars)
		}
	}
}

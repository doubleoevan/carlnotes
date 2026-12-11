// the admin dashboard's totals. every route on this router is for admins only
import { type Request, type Response, Router } from "express"
import { readCached, toCacheKey } from "../cache/cacheKey"
import { query } from "../server/db"
import { requireAdmin } from "../server/session"

const STATS_CACHE_MS = 60_000

// the totals the dashboard shows
type Stats = { account_count: number; order_count: number; revenue_cents: number }

export const statsRouter = Router()
statsRouter.use(requireAdmin)

// the account count, the order count and the paid revenue, cached for a minute
export async function readStats(_request: Request, response: Response): Promise<void> {
	const stats = await readCached(toCacheKey(["admin-stats"]), STATS_CACHE_MS, async () => {
		const [totals] = await query<Stats>(
			`select (select count(*) from accounts) as account_count,
			 (select count(*) from orders) as order_count,
			 (select coalesce(sum(total_cents), 0) from invoices where status = 'paid') as revenue_cents`,
		)
		return totals
	})
	response.json(stats)
}

statsRouter.get("/", readStats)

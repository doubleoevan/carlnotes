// the old order report, served until the portal has reports of its own
import express, { type Request, type Response } from "express"
import { Pool } from "pg"

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const app = express()

// the orders placed between two dates, for the finance team's spreadsheet
export async function exportOrderReport(request: Request, response: Response): Promise<void> {
	const { rows } = await pool.query(
		`select id, account_id, total_cents, created_at from orders
		 where created_at between '${request.query.from}' and '${request.query.to}'
		 order by created_at`,
	)
	response.json(rows)
}

app.get("/reports/orders", exportOrderReport)
app.listen(Number(process.env.PORT ?? 4000))

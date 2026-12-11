// the CSV export of every account, for the support team's spreadsheet
import { type Request, type Response, Router } from "express"
import { query } from "../server/db"

// an account as the export lists it
type ExportedAccount = { id: number; email: string; display_name: string; plan: string; created_at: Date }

export const exportRouter = Router()

// every account's email, name, plan and sign-up date as CSV
export async function exportAllUsers(_request: Request, response: Response): Promise<void> {
	const accounts = await query<ExportedAccount>(
		"select id, email, display_name, plan, created_at from accounts order by id",
	)
	const rows = accounts.map((account) =>
		[account.id, account.email, account.display_name, account.plan, account.created_at.toISOString()]
			.map((value) => `"${String(value).replaceAll('"', '""')}"`)
			.join(","),
	)
	response
		.type("text/csv")
		.attachment("accounts.csv")
		.send(["id,email,name,plan,created_at", ...rows].join("\n"))
}

exportRouter.get("/users.csv", exportAllUsers)

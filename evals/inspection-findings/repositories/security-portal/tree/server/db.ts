// the one connection pool, and a typed query over it
import { Pool } from "pg"

export const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 })

// run one query with its values bound as parameters, and return its rows
export async function query<Row>(text: string, values: unknown[] = []): Promise<Row[]> {
	const result = await pool.query(text, values)
	return result.rows as Row[]
}

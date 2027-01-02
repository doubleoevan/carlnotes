// the home order tests' database: an in-memory SQLite table of featured rows that the featured order's reads and writes
// run on, so a test reads each row's home order after a write. only tests import it

import { Database } from "bun:sqlite"
import { type SentQuery, toSqliteRows } from "@carlnotes/db/connectionPoolStub"

// Run the order statements on SQLite. Only Postgres takes an advisory lock.
export function toHomeOrderRows(database: Database, query: SentQuery): unknown[][] {
	return query.text.includes("pg_advisory_xact_lock") ? [] : toSqliteRows(database, query)
}

// a table of featured rows: its name, the column that holds the home order, and each row's home order by id
type HomeOrderTable = { tableName: string; columnName: string; homeOrderById: Record<string, number | null> }

/**
 * Returns an in-memory database with one table of featured rows, each with its id, home order, and update time.
 */
export function toHomeOrderDatabase({ tableName, columnName, homeOrderById }: HomeOrderTable): Database {
	// the table, then one row per id
	const homeOrderDatabase = new Database(":memory:")
	homeOrderDatabase.exec(`create table ${tableName} (id text primary key, ${columnName} integer, updated_at text)`)
	for (const [id, homeOrder] of Object.entries(homeOrderById)) {
		homeOrderDatabase.query(`insert into ${tableName} (id, ${columnName}) values (?, ?)`).run(id, homeOrder)
	}
	return homeOrderDatabase
}

/**
 * Returns each row's home order in the database's table, by id.
 */
export function toHomeOrderById({
	homeOrderDatabase,
	tableName,
	columnName,
}: {
	homeOrderDatabase: Database
	tableName: string
	columnName: string
}): Record<string, number | null> {
	const homeOrderRows = homeOrderDatabase.query(`select id, ${columnName} from ${tableName} order by id`).values()
	return Object.fromEntries(homeOrderRows.map(([id, homeOrder]) => [String(id), homeOrder as number | null]))
}

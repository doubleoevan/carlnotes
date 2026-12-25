// the connection pool stub that the tests share, the table row builder for the rows that the stub returns, and the
// rows of the admin gate and of an in-memory SQLite database that a test runs the stub's queries on. only tests import it

import type { Database } from "bun:sqlite"
import { decryptPrivateText, encryptPrivateText } from "@carlnotes/server/privateText"
import { type Column, getTableColumns, is, type Table } from "drizzle-orm"
import { PgCustomColumn } from "drizzle-orm/pg-core"
import { connectionPool, db } from "./index"
import { countRequestStatement } from "./queryTracing"

// the connection pool's own query and the client's own transaction, which restoreConnectionPool puts back
const originalConnectionPoolQuery = connectionPool.query
const originalDbTransaction = db.transaction

// more columns than any count selects. a read ignores the columns past its own
const EMPTY_COUNT_COLUMN_COUNT = 10

// a query that the stubbed connection pool was sent: its sql and its values
export type SentQuery = { text: string; values: unknown[] }

// a free user's, a plus user's, and an admin's access rows, in the column order the access read selects: role, plan,
// budget override
export const FREE_USER_ACCESS_ROW = ["user", "free", null]
export const PLUS_USER_ACCESS_ROW = ["user", "plus", null]
export const ADMIN_USER_ACCESS_ROW = ["admin", "free", null]

/**
 * Returns the row of a count, in every column that a read may select and by the column's name that db.$count reads.
 */
export function toCountRow(count: number): number[] {
	return Object.assign(new Array<number>(EMPTY_COUNT_COLUMN_COUNT).fill(count), { count })
}

/**
 * Returns the access row for the admin gate's read of the users table, and nothing for any other query.
 */
export function toAdminGateRows({ text, values }: SentQuery): unknown[][] {
	return text.includes('from "users"') ? toAccessRows(values) : []
}

/**
 * Returns the access row of the user that a query's values name, admin-1's as an admin's and anyone else's as a free
 * user's.
 */
export function toAccessRows(values: unknown[]): unknown[][] {
	return values.includes("admin-1") ? [ADMIN_USER_ACCESS_ROW] : [FREE_USER_ACCESS_ROW]
}

/**
 * Returns the rows a query returns when it runs on the SQLite database, with its numbered values bound by name and a
 * date bound as its ISO text.
 */
export function toSqliteRows(sqliteDatabase: Database, { text, values }: SentQuery): unknown[][] {
	// bind each numbered value by its name, then run the query
	const sqliteBindings: Record<string, string | number | boolean | null> = Object.fromEntries(
		values.map((value, i) => [`$${i + 1}`, value instanceof Date ? value.toISOString() : (value as string | null)]),
	)
	return sqliteDatabase.query(toSqliteText(text)).values(sqliteBindings) ?? []
}

// rewrite a Postgres query's text as SQLite reads it
function toSqliteText(queryText: string): string {
	// drop the casts and the row lock, and name the columns of a values list in a select
	const sqliteText = queryText
		.replaceAll(/::\w+/g, "")
		.replace(/ for (no key )?update$/, "")
		.replace(/\((values .+)\) as (\w+)\((\w+),\s*(\w+)\)/, "(select column1 as $3, column2 as $4 from ($1)) as $2")

	// SQLite takes no parentheses around a query that a union combines, so select from each one instead
	return sqliteText
		.replaceAll(" union all (", " union all select * from (")
		.replaceAll(/ from \((\(+)select /g, (_match, parentheses: string) => {
			return ` from (${"select * from (".repeat(parentheses.length)}select `
		})
}

/**
 * Returns the updates of the named table among the queries that a test sent.
 */
export function toTableUpdates(sentQueries: SentQuery[], tableName: string): SentQuery[] {
	return sentQueries.filter((sentQuery) => sentQuery.text.startsWith(`update "${tableName}"`))
}

/**
 * Returns a spend sum's one row, with the dollars given for the table that the query's from clause names, or "0" for
 * any other table.
 */
export function toSpendSumRows(queryText: string, spendDollarsByFromClause: Record<string, string>): unknown[][] {
	// find the from clause that the sum reads, among the tables given dollars
	const fromClause = Object.keys(spendDollarsByFromClause).find((spendFromClause) =>
		queryText.includes(spendFromClause),
	)
	return [[fromClause === undefined ? "0" : spendDollarsByFromClause[fromClause]]]
}

/**
 * Swaps the connection pool's query for a stub that returns the rows that toQueryRows picks, and returns each query sent.
 * A query sent inside a request counts toward the request's queries, and a transaction runs its callback on the stubbed client.
 */
export function stubConnectionPool(toQueryRows: (sentQuery: SentQuery) => unknown[] = () => []): SentQuery[] {
	// the stubbed query
	const sentQueries: SentQuery[] = []
	connectionPool.query = (async (queryConfig: string | { text: string }, values: unknown[] = []) => {
		// keep and count the query, then return its rows. a toQueryRows that throws an error fails that query
		const sentQuery = { text: typeof queryConfig === "string" ? queryConfig : queryConfig.text, values }
		sentQueries.push(sentQuery)
		countRequestStatement(sentQuery.text)
		const stubbedRows = toQueryRows(sentQuery)

		// a count always returns a row, so one that the stub leaves out counts zero in each of its columns
		const isEmptyCount = stubbedRows.length === 0 && sentQuery.text.startsWith("select count(*)")
		const rows = isEmptyCount ? [toCountRow(0)] : stubbedRows
		return { rows, fields: [], rowCount: rows.length }
	}) as unknown as typeof connectionPool.query

	// the stubbed transaction, which runs its callback on the client itself
	db.transaction = ((runTransaction: (transaction: typeof db) => Promise<unknown>) =>
		runTransaction(db)) as unknown as typeof db.transaction
	return sentQueries
}

/**
 * Puts the connection pool's own query and the client's own transaction back.
 */
export function restoreConnectionPool(): void {
	connectionPool.query = originalConnectionPoolQuery
	db.transaction = originalDbTransaction
}

/**
 * Returns a row of the table in its column order, with the given columns filled in as the database stores them, so an
 * encrypted column holds ciphertext, and every other column null.
 */
export function toTableRow(table: Table, columnValues: Record<string, unknown>): unknown[] {
	const columns = getTableColumns(table)
	return Object.keys(columns).map((columnName) => toStoredValue(columns[columnName], columnValues[columnName]))
}

/**
 * Returns a row of a select's fields in their order, with the given fields filled in as the database stores them, so a
 * field of an encrypted column holds ciphertext, and every other field null.
 */
export function toSelectionRow(selection: Record<string, unknown>, fieldValues: Record<string, unknown>): unknown[] {
	return Object.keys(selection).map((fieldName) => toStoredValue(selection[fieldName], fieldValues[fieldName]))
}

/**
 * Returns a row for a select: the stored value of each selected column, found by the column's name in the database, and
 * null for a column with no stored value.
 */
export function toNamedRow(selectText: string, storedValues: Record<string, unknown>): unknown[] {
	const columnNames: string[] = []
	let bracketDepth = 0
	let columnText = ""
	for (const textPart of selectText.slice("select ".length).split(/([(),]| from )/)) {
		// keep a comma or a `from` inside brackets in the column's text
		bracketDepth += textPart === "(" ? 1 : textPart === ")" ? -1 : 0
		if (bracketDepth > 0 || (textPart !== "," && textPart !== " from ")) {
			columnText += textPart
			continue
		}

		// keep the last quoted name of each column, and stop after the select list
		columnNames.push(columnText.match(/"(\w+)"\s*$/)?.[1] ?? "")
		columnText = ""
		if (textPart === " from ") {
			break
		}
	}
	return columnNames.map((columnName) => storedValues[columnName] ?? null)
}

/**
 * Returns text as an encryptedText column stores it, or null for null, for a row that a test builds by hand.
 */
export function toStoredText(plainText: string | null): string | null {
	return plainText === null ? null : encryptPrivateText(plainText)
}

/**
 * Returns a value as the driver reads an encryptedJson column back, or null for null, for a row that a test builds by
 * hand.
 */
export function toStoredJson(value: unknown): string | null {
	return value === null ? null : encryptPrivateText(JSON.stringify(value))
}

/**
 * Returns a value that a test's query sent, decrypted if it is an encrypted column's: the text of an encryptedText
 * value, and the parsed value of an encryptedJson one. Any other value is returned as it is.
 */
export function toPlainSentValue(value: unknown): unknown {
	// an encryptedText value is the ciphertext itself
	if (typeof value !== "string") {
		return value
	}
	const plainText = decryptPrivateText(value)
	if (plainText !== null) {
		return plainText
	}

	// an encryptedJson value is the ciphertext as a json string
	const storedText = value.startsWith('"') ? JSON.parse(value) : null
	const plainJsonText = typeof storedText === "string" ? decryptPrivateText(storedText) : null
	return plainJsonText === null ? value : JSON.parse(plainJsonText)
}

// a value as the database returns it for a field: a custom column's value goes through its own write, which
// encrypts an encrypted column's value
function toStoredValue(field: unknown, value: unknown): unknown {
	if (value === undefined || value === null) {
		return null
	}
	return is(field, PgCustomColumn) ? (field as Column).mapToDriverValue(value) : value
}

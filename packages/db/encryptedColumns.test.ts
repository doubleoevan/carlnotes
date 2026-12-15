// the encrypted columns' list holds every column of the encrypted types, the step that encrypts their plaintext values
// encrypts each once, leaves an encrypted value and a missing table alone, and stops on a batch it cannot write, and the
// rotation encrypts again every value under another key once and stops on a value the ring cannot decrypt
import { afterEach, expect, test } from "bun:test"
import { requireCurrentEncryptionKey } from "@carlnotes/server/encryptionKeys"
import {
	LEGACY_PRIVATE_TEXT_PREFIX,
	PRIVATE_TEXT_PREFIX,
	sealPrivateBytes,
	toPrivateMarker,
} from "@carlnotes/server/privateText"
import { type Column, getTableColumns, is } from "drizzle-orm"
import { PgCustomColumn, PgTable } from "drizzle-orm/pg-core"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toPlainSentValue,
	toStoredJson,
	toStoredText,
} from "./connectionPoolStub"
import {
	ENCRYPTED_COLUMNS,
	ENCRYPTED_TYPE_COLUMNS,
	encryptPlaintextColumns,
	rotateEncryptedColumns,
} from "./encryptedColumns"
import { schema } from "./index"

// one stored value of the fake database: its row's physical id and its stored text, a json value as its json text
type StoredValue = { rowId: string; storedText: string }

// the finding title's length check, as the database defines it after an earlier run added it back, and the step's
// drop and add of it
const TITLE_LENGTH_CHECK = {
	tableName: "inspection_findings",
	checkName: "inspection_findings_title_length",
	checkSql: "CHECK ((char_length(title) <= 80)) NOT VALID",
}
const TITLE_LENGTH_CHECK_DROP = 'alter table "inspection_findings" drop constraint "inspection_findings_title_length"'
const TITLE_LENGTH_CHECK_ADD =
	'alter table "inspection_findings" add constraint "inspection_findings_title_length" CHECK ((char_length(title) <= 80)) not valid'

// the key ring that the test preload sets, which a rotation test replaces and the next test gets back, and two other
// keys: one the rotation encrypts under, and the key 1 of an enc1 value
const PRELOAD_ENCRYPTION_KEYS = Bun.env.ENCRYPTION_KEYS
const NEW_KEY_ENTRY = `new:${Buffer.alloc(32, 5).toString("base64")}`
const LEGACY_KEY = Buffer.alloc(32, 1)

// put back the connection pool and the preload's key ring
afterEach(() => {
	restoreConnectionPool()
	Bun.env.ENCRYPTION_KEYS = PRELOAD_ENCRYPTION_KEYS
})

test("every column of the encrypted types is in the encrypted columns' list", () => {
	// a column of the encrypted types writes a sample value as ciphertext
	const encryptedTypeColumns = Object.values(schema)
		.filter((schemaExport) => is(schemaExport, PgTable))
		.flatMap((table) => Object.values(getTableColumns(table as PgTable)))
		.filter((column) => is(column, PgCustomColumn) && String(toSampleDriverValue(column)).includes(PRIVATE_TEXT_PREFIX))
	expect(encryptedTypeColumns.length).toBeGreaterThan(0)
	expect(new Set(ENCRYPTED_TYPE_COLUMNS)).toEqual(new Set(encryptedTypeColumns))

	// the list of every encrypted column holds them beside the chat and Personal sources columns, each once
	expect(ENCRYPTED_COLUMNS).toEqual(expect.arrayContaining(encryptedTypeColumns))
	expect(new Set(ENCRYPTED_COLUMNS).size).toBe(ENCRYPTED_COLUMNS.length)
})

test("each plaintext value is encrypted once, and a second run changes nothing", async () => {
	// two plaintext finding titles beside an encrypted one, a plaintext script, and a film table not created yet
	const encryptedTitle = toStoredText("Already encrypted") ?? ""
	const storedValues = new Map<string, StoredValue[]>([
		[
			"inspection_findings.title",
			[
				{ rowId: "(0,1)", storedText: "Each order runs its own query" },
				{ rowId: "(0,2)", storedText: encryptedTitle },
				{ rowId: "(0,4)", storedText: "The cart loads twice" },
			],
		],
		["episodes.script", [{ rowId: "(0,3)", storedText: JSON.stringify({ coldOpen: ["Welcome"] }) }]],
	])
	const sentQueries = stubFakeDatabase(storedValues, { missingTableName: "topic_videos" })

	// the three plaintext values are now ciphertext that reads back as what they held, and the encrypted title is unchanged
	expect(await encryptPlaintextColumns()).toBe(3)
	const [plainTitle, keptTitle, otherPlainTitle] = storedValues.get("inspection_findings.title") ?? []
	expect(plainTitle?.storedText.startsWith("enc2:test:")).toBe(true)
	expect(toPlainSentValue(plainTitle?.storedText)).toBe("Each order runs its own query")
	expect(toPlainSentValue(otherPlainTitle?.storedText)).toBe("The cart loads twice")
	expect(keptTitle?.storedText).toBe(encryptedTitle)
	expect(toPlainSentValue(storedValues.get("episodes.script")?.[0]?.storedText)).toEqual({ coldOpen: ["Welcome"] })

	// both titles are written in one statement, which leaves the rows' updated time as it is
	const titleUpdates = sentQueries.filter(({ text }) => text.startsWith('update "inspection_findings"'))
	expect(titleUpdates).toHaveLength(1)
	expect(titleUpdates[0]?.text).not.toContain("updated_at")

	// the missing table is never read, and a second run reads every column and writes none
	expect(sentQueries.some(({ text }) => text.includes('from "topic_videos"'))).toBe(false)
	const sentQueryCount = sentQueries.length
	expect(await encryptPlaintextColumns()).toBe(0)
	expect(sentQueries.slice(sentQueryCount).some(({ text }) => text.startsWith("update"))).toBe(false)
})

test("an outgrown length check is dropped while the step runs and added back without validating", async () => {
	// a plaintext title under a length check that an earlier run added back
	const storedValues = new Map([["inspection_findings.title", [{ rowId: "(0,1)", storedText: "Each order runs" }]]])
	const sentQueries = stubFakeDatabase(storedValues, { lengthCheck: TITLE_LENGTH_CHECK })
	expect(await encryptPlaintextColumns()).toBe(1)

	// the check is dropped before the title is written, and added back once after it
	const queryTexts = sentQueries.map(({ text }) => text)
	const dropIndex = queryTexts.indexOf(TITLE_LENGTH_CHECK_DROP)
	const writeIndex = queryTexts.findIndex((text) => text.startsWith('update "inspection_findings"'))
	expect(dropIndex).toBeGreaterThan(-1)
	expect(dropIndex).toBeLessThan(writeIndex)
	expect(queryTexts.slice(writeIndex).filter((text) => text.startsWith("alter table"))).toEqual([
		TITLE_LENGTH_CHECK_ADD,
	])
})

test("a batch whose rows all changed before they were written aborts the transaction before it can install a partial rewrite", async () => {
	// a plaintext rating note that every write finds changed
	const storedValues = new Map([["inspection_finding_ratings.note", [{ rowId: "(0,1)", storedText: "Too noisy" }]]])
	const sentQueries = stubFakeDatabase(storedValues, { lengthCheck: TITLE_LENGTH_CHECK, isEveryRowChanged: true })
	await expect(encryptPlaintextColumns()).rejects.toThrow(
		"no value of inspection_finding_ratings.note could be rewritten",
	)
	expect(sentQueries.map(({ text }) => text)).not.toContain(TITLE_LENGTH_CHECK_ADD)
})

test("a failed batch reports the column without echoing the driver parameters", async () => {
	const findingTitleMarker = crypto.randomUUID()
	const storedFindingTitles = new Map([
		["inspection_findings.title", [{ rowId: "(0,1)", storedText: findingTitleMarker }]],
	])
	// simulate a driver including input in its exception
	stubConnectionPool((rewriteQuery) => {
		if (rewriteQuery.text.startsWith('update "inspection_findings"')) {
			throw new Error(findingTitleMarker)
		}
		return toCatalogQueryRows(rewriteQuery, {}) ?? toColumnQueryRows(rewriteQuery, storedFindingTitles, {})
	})
	// only the affected column may appear in the error
	const encryptionError = await encryptPlaintextColumns().catch((rewriteError) => rewriteError)
	expect(encryptionError?.message === "failed to rewrite inspection_findings.title").toBe(true)
	expect(Bun.inspect(encryptionError).includes(findingTitleMarker)).toBe(false)
})

test("a rotation encrypts again each value under another key once, and a second run changes nothing", async () => {
	// a title and a script under the old key, then a ring that puts the new key first and holds key 1 too
	const oldTitle = toStoredText("Each order runs its own query") ?? ""
	const oldScript = JSON.stringify(toStoredJson({ coldOpen: ["Welcome"] }))
	Bun.env.ENCRYPTION_KEYS = `${NEW_KEY_ENTRY},${PRELOAD_ENCRYPTION_KEYS},1:${LEGACY_KEY.toString("base64")}`

	// those beside a title in the enc1 format, one under the new key, and a plaintext chat message
	const newTitle = toStoredText("Already rotated") ?? ""
	const storedValues = new Map<string, StoredValue[]>([
		[
			"inspection_findings.title",
			[
				{ rowId: "(0,1)", storedText: oldTitle },
				{ rowId: "(0,2)", storedText: toLegacyText("The cart loads twice") },
				{ rowId: "(0,3)", storedText: newTitle },
			],
		],
		["chat_room_messages.content", [{ rowId: "(0,4)", storedText: "a plaintext message" }]],
		["episodes.script", [{ rowId: "(0,5)", storedText: oldScript }]],
	])
	const sentQueries = stubFakeDatabase(storedValues)

	// the old and enc1 values now name the new key and read as what they held, and the others are unchanged
	expect(await rotateEncryptedColumns()).toBe(3)
	const [rotatedTitle, rotatedLegacyTitle, keptTitle] = storedValues.get("inspection_findings.title") ?? []
	expect(rotatedTitle?.storedText.startsWith("enc2:new:")).toBe(true)
	expect(toPlainSentValue(rotatedTitle?.storedText)).toBe("Each order runs its own query")
	expect(toPlainSentValue(rotatedLegacyTitle?.storedText)).toBe("The cart loads twice")
	expect(keptTitle?.storedText).toBe(newTitle)
	expect(storedValues.get("chat_room_messages.content")?.[0]?.storedText).toBe("a plaintext message")

	// the script is written again as one json string of the new ciphertext
	const rotatedScript = storedValues.get("episodes.script")?.[0]?.storedText ?? ""
	expect(JSON.parse(rotatedScript).startsWith("enc2:new:")).toBe(true)
	expect(toPlainSentValue(rotatedScript)).toEqual({ coldOpen: ["Welcome"] })

	// a second run reads every column and writes none
	const sentQueryCount = sentQueries.length
	expect(await rotateEncryptedColumns()).toBe(0)
	expect(sentQueries.slice(sentQueryCount).some(({ text }) => text.startsWith("update"))).toBe(false)
})

test("a rotation stops on a value under a key that the ring no longer holds", async () => {
	// a field note under the preload's key, read by a ring that holds only the new key
	const storedValues = new Map([
		["inspection_field_notes.text", [{ rowId: "(0,1)", storedText: toStoredText("x") ?? "" }]],
	])
	Bun.env.ENCRYPTION_KEYS = NEW_KEY_ENTRY
	stubFakeDatabase(storedValues)
	await expect(rotateEncryptedColumns()).rejects.toThrow(
		"inspection_field_notes.text cannot be decrypted with this ring",
	)
})

// a sample value as a column writes it, or null for a column that cannot write a string
function toSampleDriverValue(column: Column): unknown {
	try {
		return column.mapToDriverValue("sample")
	} catch {
		return null
	}
}

// the fake database's options: a table it has not created, whether every write finds its row changed, and the
// length check it holds
type FakeDatabaseOptions = {
	missingTableName?: string
	isEveryRowChanged?: boolean
	lengthCheck?: typeof TITLE_LENGTH_CHECK
}

// a stubbed connection pool that reads and writes the given stored values, keyed by table and column
function stubFakeDatabase(
	storedValues: Map<string, StoredValue[]>,
	fakeDatabaseOptions: FakeDatabaseOptions = {},
): ReturnType<typeof stubConnectionPool> {
	return stubConnectionPool(
		(sentQuery) =>
			toCatalogQueryRows(sentQuery, fakeDatabaseOptions) ??
			toColumnQueryRows(sentQuery, storedValues, fakeDatabaseOptions),
	)
}

// the rows of a query that reads the catalog or alters a table, or null for any other query
function toCatalogQueryRows(
	{ text, values }: SentQuery,
	{ missingTableName, lengthCheck }: FakeDatabaseOptions,
): unknown[] | null {
	// every table exists but the missing one, and the length check is the one the database holds
	if (text.includes("information_schema.columns")) {
		return values[0] === missingTableName ? [] : [[1]]
	}
	if (text.includes("from pg_constraint")) {
		return lengthCheck ? [lengthCheck] : []
	}
	return text.startsWith("alter table") ? [] : null
}

// the rows of a read or a write of a column's values
function toColumnQueryRows(
	{ text, values }: SentQuery,
	storedValues: Map<string, StoredValue[]>,
	{ isEveryRowChanged }: FakeDatabaseOptions,
): unknown[] {
	// the stored values of the query's table and column
	const tableName = text.match(/(?:from|update) "([a-z_]+)"/)?.[1]
	const columnName = text.match(/"([a-z_]+)"::text/)?.[1]
	const columnValues = storedValues.get(`${tableName}.${columnName}`) ?? []

	// a rotation's read returns the column's values under another key, and the plaintext step's those with no marker
	if (text.startsWith("select ctid::text")) {
		const isRead = text.includes("left(") ? isOtherKeyText : (markedText: string) => !markedText.startsWith("enc")
		return columnValues
			.filter(({ storedText }) => isRead(String(toMarkedText(storedText))))
			.map(({ rowId, storedText }) => [rowId, storedText])
	}

	// a write sends each row's id, the text that was read, and the written value, and changes each row that still holds
	// the text that was read
	const writtenRows: unknown[][] = []
	for (let i = 0; i < values.length; i += 3) {
		const [rowId, readText, writtenValue] = values.slice(i, i + 3)
		const storedValue = columnValues.find((columnValue) => columnValue.rowId === rowId)
		if (!isEveryRowChanged && storedValue && storedValue.storedText === readText) {
			// the row holds the written value from now on, and the write returns a row for it
			storedValue.storedText = String(writtenValue)
			writtenRows.push([1])
		}
	}
	return writtenRows
}

// whether a value's marker text names a key other than the ring's first, in either format
function isOtherKeyText(markedText: string): boolean {
	const currentMarker = toPrivateMarker(requireCurrentEncryptionKey().id)
	return (
		markedText.startsWith(LEGACY_PRIVATE_TEXT_PREFIX) ||
		(markedText.startsWith(PRIVATE_TEXT_PREFIX) && !markedText.startsWith(currentMarker))
	)
}

// a value in the enc1 format under key 1, which authenticates no additional data
function toLegacyText(plainText: string): string {
	return `${LEGACY_PRIVATE_TEXT_PREFIX}${sealPrivateBytes(LEGACY_KEY, Buffer.from(plainText), null).toString("base64")}`
}

// the text that a stored value's marker is read from: a json value's string, or the stored text itself
function toMarkedText(storedText: string): unknown {
	try {
		return JSON.parse(storedText)
	} catch {
		return storedText
	}
}

test("migration and rotation finish each authentication cursor before they open the next column", async () => {
	// require a second fetch for every column, including an authenticated empty value
	const encryptedEmptyContext = { value: toStoredText("") }
	const verifiedColumnNames: string[] = []
	let isVerificationCursorOpen = false
	let cursorFetchCount = 0
	// a second declaration would fail if the previous cursor still owned the name
	stubConnectionPool((verificationQuery) => {
		const { text: queryText } = verificationQuery
		if (queryText.startsWith("declare encrypted_values")) {
			expect(isVerificationCursorOpen).toBe(false)
			isVerificationCursorOpen = true
			cursorFetchCount = 0
			verifiedColumnNames.push(queryText.match(/select (.+?) as value/)?.[1] ?? "")
		}
		// match the requested batch size so the cursor cannot stop after its first page
		if (queryText.startsWith("fetch forward")) {
			expect(isVerificationCursorOpen).toBe(true)
			cursorFetchCount++
			expect(cursorFetchCount).toBeLessThanOrEqual(2)
			const requestedBatchSize = Number(queryText.match(/fetch forward (\d+)/)?.[1])
			return cursorFetchCount === 1 ? Array(requestedBatchSize).fill(encryptedEmptyContext) : []
		}
		// the next column reuses the same cursor name
		if (queryText === "close encrypted_values") {
			expect(cursorFetchCount).toBe(2)
			isVerificationCursorOpen = false
		}
		return toCatalogQueryRows(verificationQuery, {}) ?? []
	})

	// neither job should rewrite current values
	for (const verifyAndRewriteColumns of [encryptPlaintextColumns, rotateEncryptedColumns]) {
		verifiedColumnNames.length = 0
		expect(await verifyAndRewriteColumns()).toBe(0)
		expect(isVerificationCursorOpen).toBe(false)
		expect(verifiedColumnNames).toEqual([
			'"room_summaries"."summary"',
			'"attachments"."context"',
			'"chat_attachments"."context"',
			'"chat_attachments"."raw_text"',
			'"room_attachments"."context"',
		])
	}
})

test("migration and rotation refuse unconverted or unauthenticated chat room summaries and attachment text", async () => {
	// exercise the authentication cursor before either job can issue an update
	for (const invalidStoredText of ["", "older summary", "enc2:test:broken"]) {
		const verificationQueries = stubConnectionPool(({ text: queryText }) => {
			if (queryText.includes("information_schema.columns")) {
				return [[1]]
			}
			return queryText.startsWith("fetch forward") ? [{ value: invalidStoredText }] : []
		})

		// a current key marker alone cannot authorize the migration
		await expect(encryptPlaintextColumns()).rejects.toThrow("cannot authenticate stored text in room_summaries.summary")
		await expect(rotateEncryptedColumns()).rejects.toThrow("cannot authenticate stored text in room_summaries.summary")
		expect(verificationQueries.some(({ text: queryText }) => queryText.startsWith("update"))).toBe(false)
	}
})

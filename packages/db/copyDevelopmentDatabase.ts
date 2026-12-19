import { sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/neon-serverless"
import {
	archiveBranch,
	databaseIdentity,
	developmentBranch,
	developmentDatabase,
	originalDevelopmentBranch,
} from "./databaseTarget"
import {
	type CopyDatabase,
	type CopyTable,
	CopyVerificationError,
	orderTablesForCopy,
	readCopyReferences,
	readCopyTables,
	verifyCopyReferences,
	verifyCopySequences,
} from "./developmentTables"

const shouldCopy = Bun.argv[2] === "copy"
const recommendationsTable = "fix_prompt_model_recommendations"
const comma = sql`, `
const selfStage = sql.identifier("dev_self_reference")

// Print only allowlisted diagnostics and database codes, keeping queries and bound data private.
let active = "connection"
try {
	await runCopy()
} catch (error) {
	console.error(
		"COPY stopped",
		active,
		error instanceof CopyVerificationError ? error.message : error instanceof Error ? error.name : "error",
		(error as { cause?: { code?: string } }).cause?.code,
	)
	process.exitCode = 1
}

async function runCopy(): Promise<void> {
	if (!shouldCopy && Bun.argv[2] !== "verify") {
		throw new CopyVerificationError("Expected copy or verify")
	}
	// Refuse to overwrite any shared database after cutover.
	if (shouldCopy) {
		await confirmBeforeCutover()
	}
	const source = connect(Bun.env.ARCHIVE_DATABASE_URL)
	const target = connect(Bun.env.DATABASE_URL)
	try {
		// Require both designated branches, including the empty database name on the child.
		const from = await databaseIdentity(source)
		const to = await databaseIdentity(target)
		// Check the database names as well as the Neon branches.
		if (
			from.branch !== archiveBranch ||
			from.name !== "neondb" ||
			to.branch !== developmentBranch ||
			to.name !== developmentDatabase
		) {
			throw new CopyVerificationError("Unexpected dev copy endpoints")
		}
		// Allow the full ordered vector digest to finish on these two single-connection sessions.
		await source.execute(sql`set statement_timeout='15min'`)
		await target.execute(sql`set statement_timeout='15min'`)
		const references = await readCopyReferences(target)
		const tables = orderTablesForCopy(await readCopyTables(target), references)
		if (!tables.length) {
			throw new CopyVerificationError("Empty schema")
		}
		// Refuse unmatched seed rows before writing even the first table.
		if (shouldCopy && tables.some((table) => table.name === recommendationsTable)) {
			active = recommendationsTable
			await verifySeedKeys(source, target)
		}
		// Commit one verified table at a time. A restart skips already matching tables.
		for (const table of tables) {
			active = table.name
			await transfer(
				source,
				target,
				table,
				references.some((r) => r.child === active && r.parent === active),
			)
		}
		// Verify every relationship and the next sequence values.
		active = "references"
		await verifyCopyReferences(target, references)
		// Stop before switching dev if the next sequence value changed.
		active = "sequences"
		const sequences = await verifyCopySequences(source, target, shouldCopy)
		console.log("READY", tables.length, "tables", references.length, "foreign keys", sequences, "sequences")
	} finally {
		await Promise.all([source.$client.end(), target.$client.end()])
	}
}

async function confirmBeforeCutover(): Promise<void> {
	const result = Bun.spawnSync(
		["doppler", "secrets", "get", "DATABASE_URL", "--plain", "--project", "carlnotes", "--config", "dev"],
		{ stderr: "ignore" },
	)
	if (!result.success) {
		throw new CopyVerificationError("Cannot verify current dev")
	}
	const current = connect(result.stdout.toString().trim())
	try {
		// Verify the original server before allowing even a partial restart.
		const identity = await databaseIdentity(current)
		if (identity.branch !== originalDevelopmentBranch || identity.name !== "neondb") {
			throw new CopyVerificationError("Dev already switched")
		}
	} finally {
		await current.$client.end()
	}
}

function connect(connectionString?: string): ReturnType<typeof drizzle> {
	if (!connectionString || !new URL(connectionString).hostname.endsWith(".neon.tech")) {
		throw new CopyVerificationError("Expected direct Neon URL")
	}
	return drizzle({ connection: { connectionString, max: 1 } })
}

// Keep verification and transfer in the same column and primary-key order.
function copyColumns(table: CopyTable): {
	columns: ReturnType<typeof sql.identifier>[]
	key: ReturnType<typeof sql.join>
} {
	const columns = table.fields.map((column) => sql.identifier(column.field))
	const key = sql.join(
		table.key.map((name) => sql.identifier(name)),
		comma,
	)
	return { columns, key }
}

// Identify target-only seed keys without printing recommendation text.
async function verifySeedKeys(source: CopyDatabase, target: CopyDatabase): Promise<void> {
	const keys = sql`select encode(sha256(convert_to(row(inspection_kind,case_name,fix_effort,position)::text,'UTF8')),'hex') as digest from ${sql.identifier(recommendationsTable)}`
	const archive = await source.execute<{ digest: string }>(keys)
	const expected = new Set(archive.rows.map((row) => row.digest))
	// Identify drift by key digest without logging stored values.
	const clean = await target.execute<{ digest: string }>(keys)
	const extra = clean.rows.filter((row) => !expected.has(row.digest))
	if (extra.length) {
		throw new CopyVerificationError(
			`Target-only recommendation key digests (${extra.length}): ${extra
				.slice(0, 10)
				.map((row) => row.digest)
				.join(", ")}`,
		)
	}
}

type TableChecksums = { count: string; keys: string; checksum: string }

// Hash 4096 rows per block to stay below the bytea limit on large tables.
async function readTableChecksums(database: CopyDatabase, table: CopyTable): Promise<TableChecksums> {
	const { columns, key } = copyColumns(table)
	const digest = (blocks: typeof key): typeof key =>
		sql`encode(sha256(coalesce(string_agg(${blocks},''::bytea order by part),''::bytea)),'hex')`
	// Use identical positions for the primary key and shared column checks.
	const [result] = (
		await database.execute<TableChecksums>(
			sql`with hashed as (
				select row_number() over(order by ${key}) as pos,
					sha256(convert_to(row(${key})::text,'UTF8')) as pk_digest,
					sha256(convert_to(row(${sql.join(columns, comma)})::text,'UTF8')) as row_digest
				from ${sql.identifier(table.name)}
			), blocks as (
				select (pos-1)/4096 as part,count(*) as total,
					sha256(string_agg(pk_digest,''::bytea order by pos)) as pk_block,
					sha256(string_agg(row_digest,''::bytea order by pos)) as data_block
				from hashed group by 1
			)
			select coalesce(sum(total),0)::text as count,${digest(sql`pk_block`)} as keys,
				${digest(sql`data_block`)} as checksum from blocks`,
		)
	).rows
	if (!result) {
		throw new CopyVerificationError("Missing proof")
	}
	return result
}

async function transfer(
	source: ReturnType<typeof connect>,
	target: ReturnType<typeof connect>,
	table: CopyTable,
	hasSelfReference: boolean,
): Promise<void> {
	// Skip a completed transfer only if the count, keys and shared columns match.
	const expected = await readTableChecksums(source, table)
	const before = await readTableChecksums(target, table)
	const name = sql.identifier(table.name)
	// Refuse any unexplained target data before importing.
	if (!hasMatchingTableChecksums(before, expected)) {
		if (!shouldCopy || (before.count !== "0" && table.name !== recommendationsTable)) {
			throw new CopyVerificationError("Unexpected data")
		}
		console.log("COPY importing", table.name, expected.count)
		await target.transaction(async (tx) => {
			// Keep constraints active. Suppress derived writes only inside this table's transaction.
			await tx.execute(sql`set local statement_timeout=0`)
			await tx.execute(sql`set local lock_timeout='5s'`)
			const restoreTriggers = await suspendCopyTriggers(tx, table.name)
			if (hasSelfReference) {
				await tx.execute(sql`create temporary table ${selfStage} (like ${name}) on commit drop`)
			}
			// Insert self-referencing rows in one statement.
			await source.transaction((reader) => copyPages(reader, tx, table, Number(expected.count), hasSelfReference), {
				accessMode: "read only",
			})
			if (hasSelfReference) {
				await tx.execute(sql`insert into ${name} overriding system value select * from ${selfStage}`)
			}
			await restoreTriggers()
			// Roll back the table on any key, cardinality or stored-value mismatch.
			if (!hasMatchingTableChecksums(await readTableChecksums(tx, table), expected)) {
				throw new CopyVerificationError("Verification failed")
			}
		})
	}
	console.log("COPY verified", table.name, expected.count)
}

// Keep internal constraints, disabled triggers and replica-only triggers unchanged.
async function suspendCopyTriggers(tx: CopyDatabase, table: string): Promise<() => Promise<void>> {
	const name = sql.identifier(table)
	const triggers = await tx.execute<{ name: string; mode: string }>(sql`
		select tgname as name, tgenabled as mode from pg_trigger
		where tgrelid=to_regclass(quote_ident(${table}::text)) and not tgisinternal and tgenabled in ('O','A')`)
	for (const trigger of triggers.rows) {
		await tx.execute(sql`alter table ${name} disable trigger ${sql.identifier(trigger.name)}`)
	}
	// Restore each trigger's original firing mode before verification.
	return async () => {
		for (const trigger of triggers.rows) {
			const mode = trigger.mode === "A" ? sql`always` : sql.empty()
			await tx.execute(sql`alter table ${name} enable ${mode} trigger ${sql.identifier(trigger.name)}`)
		}
	}
}

function hasMatchingTableChecksums(left: TableChecksums, right: TableChecksums): boolean {
	return left.count === right.count && left.keys === right.keys && left.checksum === right.checksum
}

async function copyPages(
	source: CopyDatabase,
	target: CopyDatabase,
	table: CopyTable,
	count: number,
	hasSelfReference: boolean,
): Promise<void> {
	// Stage self-references and limit each release page to one large row.
	const name = sql.identifier(table.name)
	const into = hasSelfReference ? selfStage : name
	const { columns, key } = copyColumns(table)
	const pageSize = table.name === "releases" ? 1 : 200
	// Round-trip each field in Postgres text format, including SQL nulls and JSON nulls.
	const values = sql.join(
		columns.map((c) => sql`${c}::text`),
		comma,
	)
	const casts = sql.join(
		table.fields.map((c, i) => sql`(item->>${sql.raw(String(i))})::${sql.raw(c.kind)}`),
		comma,
	)
	const updates = sql.join(
		columns.map((c) => sql`${c}=excluded.${c}`),
		comma,
	)
	const conflict =
		table.name === recommendationsTable
			? sql`on conflict(inspection_kind,case_name,fix_effort,position) do update set ${updates}`
			: sql.empty()
	// Walk the ordered source once. The read-only transaction closes its cursor.
	await source.execute(
		sql`declare dev_copy no scroll cursor for select json_build_array(${values})::text as payload from ${name} order by ${key}`,
	)
	for (let offset = 0; offset < count; offset += pageSize) {
		const page = await source.execute<{ payload: string }>(
			sql`fetch forward ${sql.raw(String(pageSize))} from dev_copy`,
		)
		// Stop on a missing source page.
		if (page.rows.length !== Math.min(pageSize, count - offset)) {
			throw new CopyVerificationError("Source changed")
		}
		const payload = `[${page.rows.map((row) => row.payload).join(",")}]`
		await target.execute(
			sql`insert into ${into} (${sql.join(columns, comma)}) overriding system value select ${casts} from json_array_elements(${payload}::json) item ${conflict}`,
		)
		if (offset % 10000 === 0) {
			console.log("COPY page", table.name, offset)
		}
	}
}

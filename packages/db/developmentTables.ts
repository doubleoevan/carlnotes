import { toChunks } from "@carlnotes/contracts/arrays"
import { sql } from "drizzle-orm"
import type { NeonDatabase } from "drizzle-orm/neon-serverless"

export type CopyDatabase = Pick<NeonDatabase, "execute">
type Column = { name: string; field: string; kind: string; primary: boolean }
export type CopyTable = { name: string; fields: Column[]; key: string[] }
type Reference = { child: string; parent: string; label: string; fields: string[]; targets: string[] }

// Expose only diagnostics built from catalog names to the copy command.
export class CopyVerificationError extends Error {}

/** Reads the target column list and primary keys from Postgres. */
export async function readCopyTables(database: CopyDatabase): Promise<CopyTable[]> {
	const { rows } = await database.execute<Column>(sql`
 select c.relname as name,a.attname as field,format_type(a.atttypid,a.atttypmod) as kind,
 exists(select from pg_constraint p where p.conrelid=c.oid and p.contype='p' and a.attnum=any(p.conkey)) as "primary"
 from pg_class c join pg_attribute a on a.attrelid=c.oid
 where c.relnamespace='public'::regnamespace and c.relkind in ('r','p') and a.attnum>0 and not a.attisdropped
 order by c.relname,a.attnum`)
	const columns = new Map<string, Column[]>()
	// Keep the same field and key order on both servers.
	for (const column of rows) {
		if (!/^[a-z0-9_ (),[\]]+$/.test(column.kind)) {
			throw Error("Unsupported copy type")
		}
		// Group columns in catalog order.
		const fields = columns.get(column.name) ?? []
		fields.push(column)
		columns.set(column.name, fields)
	}
	return Array.from(columns, ([name, fields]) => ({
		name,
		fields,
		key: fields.filter((column) => column.primary).map((column) => column.field),
	}))
}

/** Reads composite references in constraint order, including previously unvalidated keys. */
export async function readCopyReferences(database: CopyDatabase): Promise<Reference[]> {
	const { rows } = await database.execute<Reference>(sql`
 select c.relname as child,f.relname as parent,s.conname as label,
 array(select attname::text from unnest(s.conkey) with ordinality k(num,pos)
       join pg_attribute a on a.attrelid=c.oid and a.attnum=k.num order by k.pos) as fields,
 array(select attname::text from unnest(s.confkey) with ordinality k(num,pos)
       join pg_attribute a on a.attrelid=f.oid and a.attnum=k.num order by k.pos) as targets
 from pg_constraint s join pg_class c on c.oid=s.conrelid join pg_class f on f.oid=s.confrelid
 where s.connamespace='public'::regnamespace and s.contype='f'`)
	return rows
}

/** Orders parents first and rejects dependency cycles before the first write. */
export function orderTablesForCopy(tables: CopyTable[], references: Reference[]): CopyTable[] {
	const pending = new Map(tables.map((t) => [t.name, t]))
	const ordered: CopyTable[] = []
	// Load self-references together in one insert.
	while (pending.size) {
		const next = Array.from(pending.values()).find(
			(t) => !references.some((r) => r.child === t.name && r.parent !== t.name && pending.has(r.parent)),
		)
		if (!next?.key.length) {
			throw Error("Missing primary key or circular references")
		}
		// Release each table to its dependents.
		ordered.push(next)
		pending.delete(next.name)
	}
	return ordered
}

/** Checks every row against its referenced parent without exporting values. */
export async function verifyCopyReferences(database: CopyDatabase, references: Reference[]): Promise<void> {
	for (const relation of references) {
		const child = sql.identifier(relation.child)
		const parent = sql.identifier(relation.parent)
		const columns = relation.fields.map((field) => sql`a.${sql.identifier(field)}`)
		const present = sql.join(
			columns.map((field) => sql`${field} is not null`),
			sql` and `,
		)
		const matches = sql.join(
			columns.map((field, i) => sql`${field}=b.${sql.identifier(relation.targets[i] as string)}`),
			sql` and `,
		)
		// Require even historical rows to satisfy each foreign key.
		const result = await database.execute(
			sql`select 1 from ${child} a where ${present} and not exists(select from ${parent} b where ${matches}) limit 1`,
		)
		if (result.rows.length) {
			throw new CopyVerificationError(`Foreign key mismatch ${relation.child}.${relation.label}`)
		}
	}
}

/** Copies and checks the exact next-value behavior of every public sequence. */
export async function verifyCopySequences(
	source: CopyDatabase,
	target: CopyDatabase,
	shouldCopy: boolean,
): Promise<number> {
	// Read the same sequence attributes from both catalogs.
	const sequences = sql`select sequencename as name, json_build_array(data_type, start_value, min_value, max_value, increment_by, cycle, cache_size)::text as definition from pg_sequences where schemaname='public' order by 1`
	type Sequence = { name: string; definition: string }
	const origin = await source.execute<Sequence>(sequences)
	const names = await target.execute<Sequence>(sequences)
	// Compare the entire definition before setting any positions.
	const expected = new Map(origin.rows.map((row) => [row.name, row.definition]))
	for (const row of names.rows) {
		if (expected.get(row.name) !== row.definition) {
			throw new CopyVerificationError(`Sequence definition mismatch ${row.name}`)
		}
		expected.delete(row.name)
	}
	// Reject archived sequences that a clean replay lacks.
	if (expected.size) {
		throw new CopyVerificationError(`Missing sequence ${expected.keys().next().value}`)
	}
	// Read public sequences directly because the catalog omits is_called.
	for (const batch of toChunks(names.rows, 100)) {
		const read = sql.join(
			batch.map(
				({ name }) =>
					sql`select ${name}::text as name,last_value::text as value,is_called as called from public.${sql.identifier(name)}`,
			),
			sql` union all `,
		)
		// Index the results by sequence name independent of reply order.
		const states = await source.execute<SequenceState>(read)
		const byName = new Map(states.rows.map((state) => [state.name, state]))

		// Validate the entire batch before changing its target positions.
		const ordered = batch.map(({ name }) => {
			const state = byName.get(name)
			if (!state) {
				throw new CopyVerificationError(`Missing sequence ${name}`)
			}
			return state
		})
		// Write positions only when copying the database.
		if (shouldCopy) {
			await copySequencePositions(target, ordered)
		}

		// Read the target separately and report the first mismatch in catalog order.
		const stored = await target.execute<SequenceState>(read)
		const storedByName = new Map(stored.rows.map((state) => [state.name, state]))
		// Compare the exact next-value behavior.
		for (const { name, value, called } of ordered) {
			const actual = storedByName.get(name)
			// Reject a changed last value or next-call flag.
			if (actual?.value !== value || actual.called !== called) {
				throw new CopyVerificationError(`Sequence mismatch ${name}`)
			}
		}
	}
	return names.rows.length
}

type SequenceState = { name: string; value: string; called: boolean }

async function copySequencePositions(target: CopyDatabase, states: SequenceState[]): Promise<void> {
	// Retain the original bigint precision and quote catalog names as identifiers.
	const values = states.map(({ name, value, called }) => sql`(${name}::text,${value}::bigint,${called}::boolean)`)
	await target.execute(
		sql`select setval(format('public.%I',s.name)::regclass,s.value,s.called) from (values ${sql.join(values, sql`,`)}) s(name,value,called)`,
	)
}

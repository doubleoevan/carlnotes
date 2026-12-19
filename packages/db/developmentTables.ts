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
	// Keep both the last value and the unused-sequence flag.
	for (const { name } of names.rows) {
		const read = sql`select last_value::text as value,is_called as called from ${sql.identifier(name)}`
		const [state] = (await source.execute<{ value: string; called: boolean }>(read)).rows
		if (!state) {
			throw new CopyVerificationError(`Missing sequence ${name}`)
		}
		// Set positions only during the copy.
		if (shouldCopy) {
			await target.execute(sql`select setval(${name}::regclass,${state.value}::bigint,${state.called})`)
		}
		// Compare the stored sequence with its archived state.
		const [stored] = (await target.execute(read)).rows
		if (JSON.stringify(state) !== JSON.stringify(stored)) {
			throw new CopyVerificationError(`Sequence mismatch ${name}`)
		}
	}
	return names.rows.length
}

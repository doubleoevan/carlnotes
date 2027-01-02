import { sql } from "drizzle-orm"
import type { MigrationMeta } from "drizzle-orm/migrator"
import type { NeonDatabase } from "drizzle-orm/neon-serverless"

// Compare definitions without table contents, generated OIDs, owners or current sequence values.
const catalog = {
	column: sql`select c.relname||'.'||a.attname as k, format_type(a.atttypid,a.atttypmod)||'/'||a.attnotnull::text||'/'||coalesce(pg_get_expr(d.adbin,d.adrelid),'none')||'/'||a.attidentity::text||a.attgenerated::text||'/'||coalesce(co.collname,'none') as v
 from pg_attribute a
 join pg_class c on c.oid=a.attrelid
 join pg_namespace n on n.oid=c.relnamespace
 left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
 left join pg_collation co on a.attcollation=co.oid
 where c.relkind in ('r','p') and n.nspname='public' and a.attnum>0 and not a.attisdropped`,
	constraints: sql`select c.relname||'.'||s.conname as k, pg_get_constraintdef(s.oid)||'/'||s.convalidated::text as v
 from pg_constraint s
 join pg_class c on c.oid=s.conrelid
 join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and s.contype<>'n'`,
	indexes: sql`select c.relname||'.'||i.relname as k, pg_get_indexdef(i.oid)||'/'||s.indisvalid::text||'/'||s.indisready::text as v
 from pg_index s
 join pg_class c on c.oid=s.indrelid
 join pg_class i on i.oid=s.indexrelid
 join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public'`,
	enums: sql`select t.typname as k,string_agg(e.enumlabel,',' order by e.enumsortorder) as v
 from pg_enum e
 join pg_type t on t.oid=e.enumtypid
 join pg_namespace n on n.oid=t.typnamespace
 where n.nspname='public'
 group by t.typname`,
	objects: sql`select 'relation.'||c.relname as k,c.relkind::text||'/'||c.relrowsecurity::text||'/'||c.relforcerowsecurity::text||'/'||case when c.relkind in ('v','m') then pg_get_viewdef(c.oid) else '' end as v
 from pg_class c
 join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in ('r','p','v','m','S')
 union all select 'trigger.'||c.relname||'.'||s.tgname,pg_get_triggerdef(s.oid)||'/'||s.tgenabled::text
 from pg_trigger s
 join pg_class c on c.oid=s.tgrelid
 join pg_namespace n on n.oid=c.relnamespace
 where not s.tgisinternal and n.nspname='public'
 union all select 'policy.'||tablename||'.'||policyname,json_build_array(permissive,qual,with_check,cmd,roles)::text
 from pg_policies
 where schemaname='public'
 union all select 'function.'||p.oid::regprocedure::text,pg_get_functiondef(p.oid)
 from pg_proc p
 join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.prokind in ('f','p') and not exists(select 1
 from pg_depend d
 where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')
 union all select 'extension.'||extname, 'installed'
 from pg_extension
 where extname in ('vector','pgcrypto','pg_trgm','citext','uuid-ossp','btree_gin','btree_gist')
 union all select 'sequence.'||sequencename,concat_ws('/',data_type,start_value,min_value,max_value,increment_by,cycle,cache_size)
 from pg_sequences
 where schemaname='public'`,
}

type Handle = Pick<NeonDatabase, "execute">
type LedgerEntry = { created: string; hash: string }
export type SchemaReport = Record<string, string>

/** Reads the installed public definitions and ordered migration receipts. */
export async function schemaReport(database: Handle): Promise<SchemaReport> {
	const objects: SchemaReport = {}
	// Index every definition by kind and qualified name.
	for (const [group, statement] of Object.entries(catalog)) {
		const rows = await database.execute<{ k: string; v: string }>(statement)
		for (const { k, v } of rows.rows) {
			objects[`${group}.${k}`] = v
		}
	}
	return objects
}

/** Fails on a missing, reordered or edited migration anywhere in the applied prefix. */
export function verifiedMigrationCount(ledger: LedgerEntry[], migrations: MigrationMeta[]): number {
	for (const [index, row] of ledger.entries()) {
		// Match both the timestamp and content hash.
		const expected = migrations[index]
		if (expected?.hash !== row.hash || String(expected.folderMillis) !== row.created) {
			throw Error(`Invalid migration ledger at position ${index + 1}`)
		}
	}
	return ledger.length
}

/** Returns receipts in installation order, including any duplicates. */
export async function ledger(database: Handle): Promise<LedgerEntry[]> {
	const result = await database.execute<LedgerEntry>(
		sql`select created_at::text as created,hash from drizzle.__drizzle_migrations order by id`,
	)
	return result.rows
}

// The model no longer has these objects, but the previous release still reads them. A later migration drops them.
const objectsAwaitingDrop = [
	"column.resources.engagement",
	"column.findings.viewer_count",
	"column.package_skills.next_release_check",
	"indexes.package_skills.skill_release_due",
]

/**
 * Returns a report without the objects that a later migration drops. Throws an error if one is already gone.
 */
export function withoutObjectsAwaitingDrop(schemaReportObjects: SchemaReport): SchemaReport {
	const keptSchemaObjects = { ...schemaReportObjects }
	for (const objectKey of objectsAwaitingDrop) {
		// Stop if the migration dropped the object, because its name no longer belongs in the list.
		if (!(objectKey in keptSchemaObjects)) {
			throw Error(`Remove ${objectKey} from the objects that wait for their drop`)
		}
		delete keptSchemaObjects[objectKey]
	}
	return keptSchemaObjects
}

// Compare Drizzle-owned objects. Keep migration-only functions, views, triggers and
// validation flags in both the upgrade and live comparisons.
export function modelObjects(report: SchemaReport): SchemaReport {
	const objects: SchemaReport = {}
	for (const [key, value] of Object.entries(report)) {
		// Leave functions and views to the full comparisons.
		if (key.startsWith("objects.function.") || key.startsWith("objects.trigger.")) {
			continue
		}
		if (key.startsWith("objects.relation.") && value.startsWith("v/")) {
			continue
		}
		// A table rename preserves the old primary key name and its backing index.
		const name = key
			.replace(".invites.topic_invites_pkey", ".invites.invites_pkey")
			.replace(
				".platform_dashboard_snapshots.site_dashboard_snapshots_pkey",
				".platform_dashboard_snapshots.platform_dashboard_snapshots_pkey",
			)
		const definition = value
			.replace("INDEX topic_invites_pkey ON", "INDEX invites_pkey ON")
			.replace("INDEX site_dashboard_snapshots_pkey ON", "INDEX platform_dashboard_snapshots_pkey ON")
		// Compare the constraint body even where existing rows await validation.
		objects[name] = name.startsWith("constraints.") ? definition.replace(/ NOT VALID\/false$/, "/true") : definition
	}
	return objects
}

/** Reports drift by name only so CI never prints definitions or defaults from dev. */
export function changedSchemaObjects(left: SchemaReport, right: SchemaReport): string[] {
	return [...new Set([...Object.keys(left), ...Object.keys(right)])].sort().filter((key) => left[key] !== right[key])
}

import { realpathSync } from "node:fs"
import { resolve } from "node:path"
import { sql } from "drizzle-orm"
import type { NeonDatabase } from "drizzle-orm/neon-serverless"
import { matchesOriginMainMigrations } from "./migrationHistory"

type DbHandle = Pick<NeonDatabase, "execute">

// Bind the Git checks to the checkout that supplies the migrator and its SQL.
const checkout = realpathSync(resolve(import.meta.dir, "../.."))

// Identify each side of the one-way dev copy independently of the supplied connection string.
export const developmentBranch = "br-little-heart-a6r225bv"
export const archiveBranch = "br-old-cloud-a6q2j8op"
export const developmentDatabase = "carlnotes_dev"
export const originalDevelopmentBranch = "br-divine-queen-a6emtkas"
const releaseBranch = "br-weathered-sunset-a6bcirlf"

type DatabaseIdentity = { branch: string | null; name: string }

/** Identifies the actual server and database before issuing any write. */
export async function databaseIdentity(database: DbHandle): Promise<DatabaseIdentity> {
	const result = await database.execute<DatabaseIdentity>(
		sql`select current_setting('neon.branch_id', true) as branch, current_database() as name`,
	)
	const identity = result.rows[0]
	if (!identity) {
		throw Error("Missing database identity")
	}
	return identity
}

/** Binds a Doppler development config to this checkout and the server's branch identity. */
export function worktreeConfig(directory: string, branch: string): string {
	const digest = new Bun.CryptoHasher("sha256")
		.update(realpathSync(directory))
		.update("\0")
		.update(branch)
		.digest("hex")
	return `dev_wt_${digest.slice(0, 20)}`
}

/** Restricts unhosted connections to the two local test harnesses. */
export function isLocalDatabase(url: URL, proxy: string | undefined): boolean {
	if (url.port !== "5432" || url.username !== "postgres" || !proxy) {
		return false
	}
	if (url.hostname === "postgres" && /^127\.0\.0\.1:\d+\/v1$/.test(proxy)) {
		return ["/carlnotes_smoke", "/carlnotes_fresh", "/carlnotes_upgrade", "/carlnotes_reference"].includes(url.pathname)
	}
	// Match the image smoke test's unique network and container names.
	const network = url.hostname.match(/^(carl-smoke-\d+)-postgres$/)?.[1]
	return Boolean(network && url.pathname === "/carlnotes" && proxy === `${network}-wsproxy:80/v1`)
}

type MigrationTarget = DatabaseIdentity & {
	config?: string
	local: boolean
	directory: string
	isSharedDevCheckout: boolean
	canInitializeEmptyDev: boolean
}

/** Refuses cross-environment connections and protects the archive from every migrator. */
export function migrationTarget(target: MigrationTarget): "isolated" | "dev" | "release" | "feature" {
	const { branch, name, config } = target
	if (target.local && !branch) {
		return "isolated"
	}
	if (!branch || target.local) {
		throw Error("Unknown migration server")
	}
	// Match release credentials to their registered branch.
	if (branch === releaseBranch && config === "prd" && name === "neondb") {
		return "release"
	}
	// Allow only the shared main checkout or the one empty cutover target.
	if (
		branch === developmentBranch &&
		name === developmentDatabase &&
		config === "dev" &&
		(target.isSharedDevCheckout || target.canInitializeEmptyDev)
	) {
		return "dev"
	}
	// Exclude every shared or archived branch from feature selection.
	if ([releaseBranch, archiveBranch, originalDevelopmentBranch, developmentBranch].includes(branch)) {
		throw Error("Protected database. Use bun run db:worktree in a feature checkout.")
	}
	if (config === worktreeConfig(target.directory, branch) && ["neondb", developmentDatabase].includes(name)) {
		return "feature"
	}
	throw Error("Unregistered development database. Run bun run db:worktree.")
}

/** Checks both the route and server before encryption, DDL, seeding or cleanup. */
export async function assertMigrationTarget(database: DbHandle): Promise<ReturnType<typeof migrationTarget>> {
	if (realpathSync(process.cwd()) !== checkout) {
		throw Error("Run the migrator from its own checkout root")
	}
	// Check the route before querying the server.
	const url = new URL(Bun.env.DATABASE_URL ?? "")
	const local = isLocalDatabase(url, Bun.env.DATABASE_WS_PROXY)
	if (!local && (Bun.env.DATABASE_WS_PROXY || !url.hostname.endsWith(".neon.tech"))) {
		throw Error("Unsupported migration endpoint")
	}
	// Confirm the connection actually reached the intended database.
	const identity = await databaseIdentity(database)
	if (`/${identity.name}` !== url.pathname) {
		throw Error("Database name mismatch")
	}
	const config = Bun.env.DOPPLER_CONFIG
	const bootstrap = Bun.argv.includes("--initialize-dev")
	// Permit bootstrap only once on the empty allowlisted branch.
	const canInitializeEmptyDev = bootstrap && identity.branch === developmentBranch && (await emptyDatabase(database))
	const isSharedDevCheckout =
		!local &&
		identity.branch === developmentBranch &&
		config === "dev" &&
		matchesOriginMainMigrations(true) &&
		Bun.spawnSync(["git", "branch", "--show-current"]).stdout.toString().trim() === "main"
	// Restrict bootstrap to a fresh committed install.
	if (bootstrap && !(canInitializeEmptyDev && matchesOriginMainMigrations(true))) {
		throw Error("Initialization requires the empty dev target and committed migrations")
	}
	return migrationTarget({
		...identity,
		config,
		local,
		isSharedDevCheckout,
		canInitializeEmptyDev,
		directory: checkout,
	})
}

async function emptyDatabase(database: DbHandle): Promise<boolean> {
	// Refuse bootstrap over existing objects even if no migration ledger exists.
	const result = await database.execute<{ empty: boolean }>(
		sql`select to_regnamespace('drizzle') is null
		and not exists(select from pg_class where relnamespace='public'::regnamespace)
		and not exists(select from pg_proc where pronamespace='public'::regnamespace)
		and not exists(select from pg_type where typnamespace='public'::regnamespace)
		and not exists(select from pg_namespace where nspname not in ('public','information_schema') and nspname !~ '^pg_')
		as empty`,
	)
	return result.rows[0]?.empty === true
}

// the app's database client. a pooled Neon connection bound to the domain schema

import { MINIMUM_SHOWN_FINDINGS } from "@carlnotes/contracts/enums"
import { toPositiveInteger } from "@carlnotes/server/envSettings"
import { inspectionAttempt, retryOperation } from "@carlnotes/server/inspectionRetry"
import { reportError } from "@carlnotes/server/monitoring"
import type { PoolGauges } from "@carlnotes/server/runtimeGauges"
import { neonConfig, Pool } from "@neondatabase/serverless"
import { and, eq, isNotNull, type SQL, type SQLWrapper, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/neon-serverless"
import { traceQueries } from "./queryTracing"
import * as billing from "./schema/billing"
import * as chat from "./schema/chat"
import * as columns from "./schema/columns"
import * as dailyCounts from "./schema/dailyCounts"
import * as dashboards from "./schema/dashboards"
import * as fixPrompts from "./schema/fixPrompts"
import * as inspectionChat from "./schema/inspectionChat"
import * as inspectionFieldNotes from "./schema/inspectionFieldNotes"
import * as inspectionFileNotes from "./schema/inspectionFileNotes"
import * as inspectionRepositories from "./schema/inspectionRepositories"
import * as inspections from "./schema/inspections"
import * as invites from "./schema/invites"
import * as jobLeases from "./schema/jobLeases"
import * as mobileMinimumVersions from "./schema/mobileMinimumVersions"
import * as notes from "./schema/notes"
import * as notificationsEmailSends from "./schema/notificationsEmailSends"
import * as packageSkills from "./schema/packageSkills"
import * as personalSources from "./schema/personalSources"
import * as podcast from "./schema/podcast"
import * as pushDevices from "./schema/pushDevices"
import * as releases from "./schema/releases"
import * as reports from "./schema/reports"
import * as scanCalendar from "./schema/scanCalendar"
import * as scans from "./schema/scans"
import * as social from "./schema/social"
import * as spendControlSettings from "./schema/spendControlSettings"
import * as spends from "./schema/spends"
import * as storage from "./schema/storage"
import * as teams from "./schema/teams"
import * as teamTopics from "./schema/teamTopics"
import * as topicEmailSends from "./schema/topicEmailSends"
import * as topicImages from "./schema/topicImages"
import * as topicMemories from "./schema/topicMemories"
import * as topicPosts from "./schema/topicPosts"
import * as topics from "./schema/topics"
import * as topicTransfers from "./schema/topicTransfers"
import * as uncheckedImages from "./schema/uncheckedImages"
import * as userBlocks from "./schema/userBlocks"
import * as users from "./schema/users"
import * as vectors from "./schema/vectors"
import * as viewerCounts from "./schema/viewerCounts"
import { inspectionTopicFilter } from "./topicKindFilters"

// the defaults for the pool's size and for how long a request waits for a connection.
// the size is what the pool keeps if the max_connections read fails
const DEFAULT_POOL_MAX = 15
const DEFAULT_CONNECT_TIMEOUT_MS = 10_000

// how many pool shares the processes that can hold a pool at once take together: two api replicas, two web replicas,
// two main worker replicas at two pool shares each, one film replica, one inspection replica, the sweep, the budget
// reset, and three more for the replicas a rolling deploy overlaps with and the release jobs. DATABASE_POOL_COUNT
// overrides it, and production sets it to the sum with every service at its autoscaling maximum
const DEFAULT_POOL_COUNT = 15

// the pool shares one process takes: two for a Temporal worker that runs Scans, and one for every other process
export type PoolShares = 1 | 2

// the share of max_connections that Neon's connection pooler holds on its server side for one user and database
const POOLER_SERVER_SHARE = 0.9

// reach a plain Postgres through Neon's WebSocket proxy if DATABASE_WS_PROXY names one
configureWebSocketProxy(process.env.DATABASE_WS_PROXY)

// one pooled Neon client for the app. a request that waits past the timeout for a connection fails with an error
export const connectionPool = new Pool({
	connectionString: process.env.DATABASE_URL,
	max: toPositiveInteger(process.env.DATABASE_POOL_MAX, DEFAULT_POOL_MAX),
	connectionTimeoutMillis: toPositiveInteger(process.env.DATABASE_CONNECT_TIMEOUT_MS, DEFAULT_CONNECT_TIMEOUT_MS),
})

// log background pool errors and idle-client failures so an unhandled event never crashes the process
connectionPool.on("error", (error: Error) => console.error("neon pool error", error))

// count and trace each statement a request sends
traceQueries(connectionPool)

// the full domain schema, one object over every schema file, and the drizzle client bound to it
export const schema = {
	...billing,
	...chat,
	...columns,
	...dashboards,
	...fixPrompts,
	...inspectionChat,
	...inspectionFileNotes,
	...inspectionFieldNotes,
	...inspectionRepositories,
	...inspections,
	...uncheckedImages,
	...invites,
	...jobLeases,
	...packageSkills,
	...personalSources,
	...mobileMinimumVersions,
	...notes,
	...notificationsEmailSends,
	...podcast,
	...topicImages,
	...topicMemories,
	...topicPosts,
	...pushDevices,
	...releases,
	...reports,
	...dailyCounts,
	...scanCalendar,
	...scans,
	...social,
	...spendControlSettings,
	...spends,
	...storage,
	...teams,
	...teamTopics,
	...topicEmailSends,
	...topics,
	...topicTransfers,
	...userBlocks,
	...users,
	...vectors,
	...viewerCounts,
}
export const db = drizzle(connectionPool, { schema })

// retry pooled standalone statements, leaving transactional queries to their enclosing transaction
const poolQuery = connectionPool.query.bind(connectionPool) as (...queryArguments: unknown[]) => Promise<unknown>
connectionPool.query = ((...queryArguments: unknown[]) => {
	if (!inspectionAttempt.getStore() || typeof queryArguments.at(-1) === "function") {
		return poolQuery(...queryArguments)
	}
	return retryOperation({ boundary: "postgres", operation: "query", run: () => poolQuery(...queryArguments) })
}) as typeof connectionPool.query

// restart the transaction on a fresh connection after a rollback or failover
const transact = db.transaction.bind(db)
db.transaction = (run, config) =>
	inspectionAttempt.getStore()
		? retryOperation({
				boundary: "postgres",
				operation: "transaction",
				run: (signal) =>
					transact(async (transaction) => {
						// Roll back a late transaction if its activity has already released the caller.
						signal.throwIfAborted()
						const transactionResult = await run(transaction)
						signal.throwIfAborted()
						return transactionResult
					}, config),
			})
		: transact(run, config)

// the client that a db.transaction callback gets, which runs its statements in the transaction
export type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0]

// the transaction a caller is already inside, or the pool if there is none
export type DbHandle = typeof db | DbTransaction

// a finding is shown unless a user rated the finding thumbs down
export const isFindingShown = sql<boolean>`${schema.findings.rating} is distinct from 'down'`

// a Scan still running, and a Source still waiting on its screen. each status is written into the SQL, because a plan
// made without a bound status's value cannot prove the predicate of the partial index that holds those rows
export const isScanRunning = sql<boolean>`${schema.scans.status} = 'running'`
export const isSourcePending = sql<boolean>`${schema.sources.status} = 'pending'`

// a resource that the current embedding model embedded
export const isCurrentModelEmbedding = and(
	isNotNull(schema.resources.embedding),
	eq(schema.resources.embeddingModel, scans.EMBED_MODEL_NAME),
)

// the setting that keeps a transaction's HNSW index scans going past their first candidates, in exact distance order
export const ITERATIVE_INDEX_SCAN_SETTING = "set local hnsw.iterative_scan = strict_order"

/**
 * Returns whether a topic, by its id column or a bound id, has enough Findings that no user rated down to be listed.
 * The count stops at the minimum, so a busy topic costs as many index rows as the minimum and never all its Findings.
 */
function hasEnoughFindingsToList(topicId: SQLWrapper | string): SQL {
	return sql`(select count(*) from (select 1 from ${schema.findings} where ${schema.findings.topicId} = ${topicId} and ${isFindingShown} limit ${MINIMUM_SHOWN_FINDINGS}) as "shown_findings") >= ${MINIMUM_SHOWN_FINDINGS}`
}

// whether a topic, by its id column, has a published podcast episode
function hasPublishedPodcastEpisode(topicId: SQLWrapper): SQL {
	return sql`exists (select 1 from ${schema.podcastEpisodes} where ${schema.podcastEpisodes.topicId} = ${topicId} and ${schema.podcastEpisodes.status} = 'published')`
}

/**
 * Whether a TopicRow is public and shown. An inspection Topic holds no Findings, so it is shown once it has a published
 * podcast episode, and any other Topic is shown once it has enough Findings that no user rated down to be listed.
 */
export const isPublicAndShown = and(
	eq(schema.topics.visibility, "public"),
	sql`(case when ${inspectionTopicFilter} then ${hasPublishedPodcastEpisode(schema.topics.id)} else ${hasEnoughFindingsToList(schema.topics.id)} end)`,
)

/**
 * Runs a read in a transaction whose HNSW index scans continue past their first candidates in exact distance order,
 * so filters applied after the index still fill the read's limit.
 */
export async function runWithIterativeIndexScan<Result>(
	runRead: (transaction: DbTransaction) => Promise<Result>,
): Promise<Result> {
	// the setting holds for this transaction alone. neon's connection pooler drops a session setting between transactions
	return db.transaction(async (transaction) => {
		await transaction.execute(sql.raw(ITERATIVE_INDEX_SCAN_SETTING))
		return runRead(transaction)
	})
}

/**
 * Whether an error is Postgres rejecting a duplicate key, checked through each cause that a driver wraps the error in.
 */
export function isUniqueViolation(error: unknown): boolean {
	return hasPostgresErrorCode(error, "23505")
}

/**
 * Whether Postgres ended a transaction because it and another one waited for each other. None of its writes stay, so it
 * can run again.
 */
export function isDeadlock(error: unknown): boolean {
	return hasPostgresErrorCode(error, "40P01")
}

function hasPostgresErrorCode(error: unknown, postgresErrorCode: string): boolean {
	for (let cause = error; cause; cause = (cause as { cause?: unknown }).cause) {
		if ((cause as { code?: string }).code === postgresErrorCode) {
			return true
		}
	}
	return false
}

/**
 * Returns the pool's counts: its open clients, the idle ones, and the requests waiting for one.
 */
export function readPoolGauges(): PoolGauges {
	return {
		totalCount: connectionPool.totalCount,
		idleCount: connectionPool.idleCount,
		waitingCount: connectionPool.waitingCount,
	}
}

/**
 * Sends every connection through a Neon WebSocket proxy, such as `wsproxy:80/v1`, over plain WebSockets and plain
 * Postgres. No proxy leaves Neon's own secure defaults.
 */
export function configureWebSocketProxy(webSocketProxy: string | undefined): void {
	if (!webSocketProxy) {
		return
	}

	// warn on boot, then turn off the driver's TLS and its pipelined startup. the proxy and Postgres speak no TLS
	console.warn(`DATABASE_WS_PROXY sends every database connection through ${webSocketProxy} without TLS`)
	neonConfig.wsProxy = webSocketProxy
	neonConfig.useSecureWebSocket = false
	neonConfig.pipelineTLS = false
	neonConfig.pipelineConnect = false
}

/**
 * Sizes the pool from the database, unless DATABASE_POOL_MAX sets the size. One pool share is the connection
 * pooler's share of the database's max_connections divided by the pool count, and the pool holds the process's own
 * pool shares of it: one, or two for a Temporal worker that runs Scans. A failed read keeps the default and reports the
 * failure. Logs the size it sets.
 */
export async function sizeConnectionPool(poolShares: PoolShares = 1): Promise<number> {
	// keep a size that configuration sets
	const poolMaxOverride = toPositiveInteger(process.env.DATABASE_POOL_MAX, 0)
	if (poolMaxOverride > 0) {
		connectionPool.options.max = poolMaxOverride
		console.log(`database pool sized to ${poolMaxOverride} connections from DATABASE_POOL_MAX`)
		return poolMaxOverride
	}

	// keep the default without a connection string
	if (!process.env.DATABASE_URL) {
		return DEFAULT_POOL_MAX
	}

	// read max_connections, then size the pool to its shares of the connection pooler's share of it, split across
	// the pool shares that can be held at once
	const poolCount = toPositiveInteger(process.env.DATABASE_POOL_COUNT, DEFAULT_POOL_COUNT)
	try {
		const { rows: maxConnectionsRows } = await connectionPool.query<{ max_connections: string }>("show max_connections")
		const maxConnections = toPositiveInteger(maxConnectionsRows[0]?.max_connections, 0)
		if (maxConnections === 0) {
			throw new Error(`max_connections read as ${maxConnectionsRows[0]?.max_connections}`)
		}

		// set the size for the pool's next checkout and log it
		const poolMax = poolShares * Math.max(1, Math.floor((POOLER_SERVER_SHARE * maxConnections) / poolCount))
		connectionPool.options.max = poolMax
		console.log(
			`database pool sized to ${poolMax} connections, ${poolShares} of ${poolCount} pool shares, from max_connections ${maxConnections}`,
		)
		return poolMax
	} catch (error) {
		// keep the default and report the failed read
		console.error(`database pool kept at ${DEFAULT_POOL_MAX} connections: the max_connections read failed`, error)
		reportError(error, "database")
		return DEFAULT_POOL_MAX
	}
}

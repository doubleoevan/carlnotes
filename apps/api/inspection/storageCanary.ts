// keep the write canary separate from the read-only owner smoke and every shared store

import { db } from "@carlnotes/db"
import { cacheJson, deleteRedisKeys, readAndResetRedisGauges, runWithRedis } from "@carlnotes/db/redis"
import { sql } from "drizzle-orm"

const STORAGE_TEST_DATABASE_NAME = "carlnotes_encryption_canary"

/**
 * Refuses shared or remote stores before the first query or upload.
 */
export function requireDisposableStores(storeSettings: Record<string, string | undefined>): void {
	const databaseUrl = new URL(storeSettings.DATABASE_URL ?? "about:blank")
	if (
		databaseUrl.protocol !== "postgresql:" ||
		databaseUrl.hostname !== "postgres" ||
		databaseUrl.port !== "5432" ||
		databaseUrl.pathname !== `/${STORAGE_TEST_DATABASE_NAME}` ||
		databaseUrl.search !== "?sslmode=disable" ||
		// only the isolated services can receive writes
		storeSettings.DATABASE_WS_PROXY !== "127.0.0.1:25487/v1" ||
		storeSettings.REDIS_URL !== "redis://127.0.0.1:25489" ||
		// the test creates its own S3 endpoint after this check
		storeSettings.S3_ENDPOINT ||
		storeSettings.S3_BUCKET ||
		storeSettings.S3_ACCESS_KEY_ID ||
		storeSettings.S3_SECRET_ACCESS_KEY
	) {
		throw new Error("Storage canary requires its isolated Postgres, Redis and an unset bucket")
	}
}

/**
 * Identifies a failed observation without including query parameters, responses or markers.
 */
export function assertStorageCheck(hasPassed: unknown, checkLocation: string): asserts hasPassed {
	if (!hasPassed) {
		throw new Error(`Storage canary failed at ${checkLocation}`)
	}
}

type ProtectedMarkerCheckOptions = {
	checkLocation: string
	observedContent: string | Uint8Array | undefined
	forbiddenMarkers: string[]
}

/**
 * Requires a nonempty observation with none of the protected markers.
 */
export function assertNoProtectedMarkers({
	checkLocation,
	observedContent,
	forbiddenMarkers,
}: ProtectedMarkerCheckOptions): void {
	// a missing observation cannot prove absence
	const observedBytes =
		typeof observedContent === "string"
			? Buffer.from(observedContent)
			: observedContent && Buffer.from(observedContent.buffer, observedContent.byteOffset, observedContent.byteLength)
	assertStorageCheck(
		observedBytes?.length && !forbiddenMarkers.some((forbiddenMarker) => observedBytes.includes(forbiddenMarker)),
		checkLocation,
	)
}

type RunEncryptionJobOptions = {
	encryptionJob: "migrate" | "rotate"
	forbiddenMarkers: string[]
	expectedProgressLines: string[]
	shouldJobFail?: boolean
}

/**
 * Verifies a real migration or rotation process and reports only its aggregate counts.
 */
export async function runEncryptionJob({
	encryptionJob,
	forbiddenMarkers,
	expectedProgressLines,
	shouldJobFail = false,
}: RunEncryptionJobOptions): Promise<void> {
	const encryptionScriptPath =
		encryptionJob === "migrate" ? "packages/db/migrate.ts" : "scripts/rotate-encryption-keys.ts"
	const jobProcess = Bun.spawn(["bun", encryptionScriptPath], { env: { ...Bun.env }, stdout: "pipe", stderr: "pipe" })
	const [jobOutput, jobErrors, jobExitCode] = await Promise.all([
		new Response(jobProcess.stdout).text(),
		new Response(jobProcess.stderr).text(),
		jobProcess.exited,
	])
	// check stderr as well as the aggregate progress lines
	assertNoProtectedMarkers({
		checkLocation: `${encryptionJob} logs`,
		observedContent: jobOutput + jobErrors,
		forbiddenMarkers,
	})
	const jobProgressLines = jobOutput.split("\n").filter((progressLine) => /^\d+ |Count:/.test(progressLine))
	console.info(jobProgressLines.join(" "))
	if (shouldJobFail) {
		assertStorageCheck(jobExitCode !== 0 && jobErrors.includes("Encryption rotation failed"), encryptionJob)
		return
	}
	// every object category must report a count, including categories with zero rewrites
	assertStorageCheck(jobExitCode === 0, encryptionJob)
	for (const expectedProgressLine of expectedProgressLines) {
		const expectedProgressLineCount = expectedProgressLine.includes("Count:") ? 3 : 1
		assertStorageCheck(
			jobProgressLines.filter((progressLine) => progressLine.trim().replace(/,$/, "") === expectedProgressLine)
				.length === expectedProgressLineCount,
			encryptionJob,
		)
	}
}

/**
 * Proves a cache hit was observed and checks every key and value in the dedicated store.
 */
export async function checkRedisForProtectedText(forbiddenMarkers: string[]): Promise<void> {
	// exercise the same connection and counters as the API
	const controlCacheKey = crypto.randomUUID()
	const cacheControlEntry = { key: controlCacheKey, ttlMs: 60000, load: async () => 1 }
	try {
		await cacheJson(cacheControlEntry)
		await cacheJson(cacheControlEntry)
		// both the initial miss and subsequent hit must reach this Redis
		const redisGauges = readAndResetRedisGauges()
		// require a successful read and write on this Redis connection
		if (
			!redisGauges.isConnected ||
			!redisGauges.cacheHitCount ||
			!redisGauges.cacheMissCount ||
			redisGauges.errorCount
		) {
			throw new Error("Missing cache observations")
		}
		// check the counters for the same markers as the cached values
		assertNoProtectedMarkers({
			checkLocation: "Redis metrics",
			observedContent: JSON.stringify(redisGauges),
			forbiddenMarkers,
		})

		// keep assertions outside the Redis callback so a failed check retains its location
		const cacheKeys = await runWithRedis(
			"list test cache keys",
			async (redisClient) => (await redisClient.send("KEYS", ["*"])) as string[],
		)
		assertStorageCheck(cacheKeys, "Redis key listing")
		assertStorageCheck(cacheKeys.includes(controlCacheKey), "Redis control key")
		for (const cacheKey of cacheKeys) {
			// check the original binary value before any application decoder runs
			assertNoProtectedMarkers({ checkLocation: "Redis key", observedContent: cacheKey, forbiddenMarkers })
			const cachedValueBytes = await runWithRedis("read test cache value", (redisClient) =>
				redisClient.getBuffer(cacheKey),
			)
			assertNoProtectedMarkers({
				checkLocation: "Redis value",
				observedContent: cachedValueBytes ?? undefined,
				forbiddenMarkers,
			})
		}
	} finally {
		await deleteRedisKeys(controlCacheKey)
	}
}

// serve the S3 methods used by the real Bun client, including versioned writes and object listing
type LocalS3ObjectVersion = { bytes: Uint8Array<ArrayBuffer>; contentType: string; etag: string }
export type LocalS3Bucket = { objectsByKey: Map<string, LocalS3ObjectVersion>; stop: () => void }

/**
 * Starts a process-local bucket with no credentials or routes to a real object store.
 */
export function startLocalS3Bucket(): LocalS3Bucket {
	const objectsByKey = new Map<string, LocalS3ObjectVersion>()
	const localBucketName = "encryption-canary"
	const localS3Server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(s3Request) {
			const objectUrl = new URL(s3Request.url)
			const objectKey = decodeURIComponent(objectUrl.pathname.slice(localBucketName.length + 2))
			const storedObject = objectsByKey.get(objectKey)
			// the rotation lists only its two Inspection prefixes
			if (objectUrl.searchParams.has("list-type") || objectUrl.searchParams.has("prefix")) {
				const objectPrefix = objectUrl.searchParams.get("prefix") ?? ""
				const objectListXmlEntries = [...objectsByKey.keys()]
					.filter((listedObjectKey) => listedObjectKey.startsWith(objectPrefix))
					.map((listedObjectKey) => `<Contents><Key>${listedObjectKey}</Key><Size>1</Size></Contents>`)
				return new Response(
					`<ListBucketResult><IsTruncated>false</IsTruncated>${objectListXmlEntries.join("")}</ListBucketResult>`,
				)
			}
			// use the ETag from the same read as the file data
			if (s3Request.method === "PUT") {
				const ifMatchEtag = s3Request.headers.get("if-match")
				if (ifMatchEtag && storedObject?.etag !== ifMatchEtag) {
					return new Response(null, { status: 412 })
				}
				// every successful put publishes a new version
				const newObjectEtag = `"${crypto.randomUUID()}"`
				objectsByKey.set(objectKey, {
					bytes: new Uint8Array(await s3Request.arrayBuffer()),
					contentType: s3Request.headers.get("content-type") ?? "",
					etag: newObjectEtag,
				})
				return new Response(null, { headers: { etag: newObjectEtag } })
			}
			// a removed key must disappear from the next list and GET
			if (s3Request.method === "DELETE") {
				objectsByKey.delete(objectKey)
				return new Response(null, { status: 204 })
			}
			return storedObject
				? new Response(storedObject.bytes, {
						headers: { "Content-Type": storedObject.contentType, etag: storedObject.etag },
					})
				: new Response(null, { status: 404 })
		},
	})
	Object.assign(Bun.env, {
		S3_ENDPOINT: `http://127.0.0.1:${localS3Server.port}`,
		S3_BUCKET: localBucketName,
		S3_REGION: "us-east-1",
		S3_ACCESS_KEY_ID: crypto.randomUUID(),
		S3_SECRET_ACCESS_KEY: crypto.randomUUID(),
	})
	return {
		objectsByKey,
		stop: () => {
			localS3Server.stop(true)
			objectsByKey.clear()
		},
	}
}

/**
 * Checks the raw stores before and after key rotation, bypassing the mapped readers.
 */
export async function checkRawStoresForProtectedText(
	localS3Bucket: LocalS3Bucket,
	forbiddenMarkers: string[],
): Promise<void> {
	// scan raw rows across all application tables, including derived columns and search vectors
	const applicationTableNames = await db.execute<{ name: string }>(
		sql`select tablename as name from pg_tables where schemaname=current_schema()`,
	)
	assertStorageCheck(
		applicationTableNames.rows.some(({ name: tableName }) => tableName === "attachments"),
		"database catalog",
	)
	for (const { name: tableName } of applicationTableNames.rows) {
		const rawTableRows = await db.execute(sql`select row_to_json(r)::text as value from ${sql.identifier(tableName)} r`)
		assertNoProtectedMarkers({
			checkLocation: `Postgres ${tableName}`,
			observedContent: JSON.stringify(rawTableRows.rows),
			forbiddenMarkers,
		})
	}
	// check index definitions and the application cache separately from table data
	const indexDefinitions = await db.execute(sql`select indexdef from pg_indexes where schemaname=current_schema()`)
	assertStorageCheck(indexDefinitions.rows.length > 0, "indexes")
	assertNoProtectedMarkers({
		checkLocation: "index definitions",
		observedContent: JSON.stringify(indexDefinitions.rows),
		forbiddenMarkers,
	})
	await checkRedisForProtectedText(forbiddenMarkers)
	// a bucket can disclose content through names as well as bytes
	assertStorageCheck(localS3Bucket.objectsByKey.size >= 2, "R2 objects")
	for (const [objectKey, storedObjectVersion] of localS3Bucket.objectsByKey) {
		assertNoProtectedMarkers({ checkLocation: "R2 key", observedContent: objectKey, forbiddenMarkers })
		assertNoProtectedMarkers({ checkLocation: "R2 file", observedContent: storedObjectVersion.bytes, forbiddenMarkers })
	}
}

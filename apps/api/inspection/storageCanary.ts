// keep the write canary separate from the read-only owner smoke and every shared store

import { cacheJson, deleteRedisKeys, readAndResetRedisGauges, runWithRedis } from "@carlnotes/db/redis"

const CANARY_DATABASE_NAME = "carlnotes_encryption_canary"

/**
 * Refuses shared or remote stores before the first query or upload.
 */
export function requireDisposableStores(storeSettings: Record<string, string | undefined>): void {
	const databaseUrl = new URL(storeSettings.DATABASE_URL ?? "about:blank")
	if (
		databaseUrl.protocol !== "postgresql:" ||
		databaseUrl.hostname !== "postgres" ||
		databaseUrl.port !== "5432" ||
		databaseUrl.pathname !== `/${CANARY_DATABASE_NAME}` ||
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
export function assertCanary(condition: unknown, location: string): asserts condition {
	if (!condition) {
		throw new Error(`Storage canary failed at ${location}`)
	}
}

type CheckStorageSampleOptions = {
	location: string
	sample: string | Uint8Array | undefined
	forbiddenMarkers: string[]
}

/**
 * Requires a nonempty observation with none of the protected markers.
 */
export function checkStorageSample({ location, sample, forbiddenMarkers }: CheckStorageSampleOptions): void {
	// a missing observation cannot prove absence
	const sampleBytes =
		typeof sample === "string"
			? Buffer.from(sample)
			: sample && Buffer.from(sample.buffer, sample.byteOffset, sample.byteLength)
	assertCanary(
		sampleBytes?.length && !forbiddenMarkers.some((forbiddenMarker) => sampleBytes.includes(forbiddenMarker)),
		location,
	)
}

type RunStorageJobOptions = {
	job: "migrate" | "rotate"
	forbiddenMarkers: string[]
	expectedProgressLines: string[]
	shouldJobFail?: boolean
}

/**
 * Verifies a real migration or rotation process and reports only its aggregate counts.
 */
export async function runStorageJob({
	job,
	forbiddenMarkers,
	expectedProgressLines,
	shouldJobFail = false,
}: RunStorageJobOptions): Promise<void> {
	const jobEntryPath = job === "migrate" ? "packages/db/migrate.ts" : "scripts/rotate-encryption-keys.ts"
	const jobProcess = Bun.spawn(["bun", jobEntryPath], { env: { ...Bun.env }, stdout: "pipe", stderr: "pipe" })
	const [jobOutput, jobErrors, jobExitCode] = await Promise.all([
		new Response(jobProcess.stdout).text(),
		new Response(jobProcess.stderr).text(),
		jobProcess.exited,
	])
	// check stderr as well as the aggregate progress lines
	checkStorageSample({ location: `${job} logs`, sample: jobOutput + jobErrors, forbiddenMarkers })
	const jobProgressLines = jobOutput.split("\n").filter((line) => /^\d+ |Count:/.test(line))
	console.info(jobProgressLines.join(" "))
	if (shouldJobFail) {
		assertCanary(jobExitCode !== 0 && jobErrors.includes("Encryption rotation failed"), job)
		return
	}
	// every object category must report a count, including categories with zero rewrites
	assertCanary(jobExitCode === 0, job)
	for (const expectedProgressLine of expectedProgressLines) {
		const expectedOccurrenceCount = expectedProgressLine.includes("Count:") ? 3 : 1
		assertCanary(
			jobProgressLines.filter((line) => line.trim().replace(/,$/, "") === expectedProgressLine).length ===
				expectedOccurrenceCount,
			job,
		)
	}
}

/**
 * Proves a cache hit was observed and checks every key and value in the dedicated store.
 */
export async function checkCanaryCache(forbiddenMarkers: string[]): Promise<void> {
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
		checkStorageSample({ location: "Redis metrics", sample: JSON.stringify(redisGauges), forbiddenMarkers })

		// the fixture has a small, fixed number of keys. require an explicit reader for each type
		const hasControlKey = await runWithRedis("canary", async (redisClient) => {
			const cacheKeys = (await redisClient.send("KEYS", ["*"])) as string[]
			// check the original binary value before any application decoder runs
			for (const cacheKey of cacheKeys) {
				checkStorageSample({ location: "cache key", sample: cacheKey, forbiddenMarkers })
				const cachedValueBytes = await redisClient.getBuffer(cacheKey)
				checkStorageSample({ location: "cache value", sample: cachedValueBytes ?? undefined, forbiddenMarkers })
			}
			return cacheKeys.includes(controlCacheKey)
		})
		// the control also catches a failed key listing
		assertCanary(hasControlKey, "Redis")
	} finally {
		await deleteRedisKeys(controlCacheKey)
	}
}

// serve the S3 methods used by the real Bun client, including versioned writes and object listing
type CanaryFileVersion = { bytes: Uint8Array<ArrayBuffer>; contentType: string; etag: string }
type CanaryBucket = { files: Map<string, CanaryFileVersion>; stop: () => void }

/**
 * Starts a process-local bucket with no credentials or routes to a real object store.
 */
export function startCanaryBucket(): CanaryBucket {
	const storedFiles = new Map<string, CanaryFileVersion>()
	const bucketName = "encryption-canary"
	const bucketServer = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(request) {
			const objectUrl = new URL(request.url)
			const objectKey = decodeURIComponent(objectUrl.pathname.slice(bucketName.length + 2))
			const storedObject = storedFiles.get(objectKey)
			// the rotation lists only its two Inspection prefixes
			if (objectUrl.searchParams.has("list-type") || objectUrl.searchParams.has("prefix")) {
				const objectPrefix = objectUrl.searchParams.get("prefix") ?? ""
				const objectEntries = [...storedFiles.keys()]
					.filter((listedObjectKey) => listedObjectKey.startsWith(objectPrefix))
					.map((listedObjectKey) => `<Contents><Key>${listedObjectKey}</Key><Size>1</Size></Contents>`)
				return new Response(
					`<ListBucketResult><IsTruncated>false</IsTruncated>${objectEntries.join("")}</ListBucketResult>`,
				)
			}
			// use the ETag from the same read as the file data
			if (request.method === "PUT") {
				const expectedEtag = request.headers.get("if-match")
				if (expectedEtag && storedObject?.etag !== expectedEtag) {
					return new Response(null, { status: 412 })
				}
				// every successful put publishes a new version
				const objectEtag = `"${crypto.randomUUID()}"`
				storedFiles.set(objectKey, {
					bytes: new Uint8Array(await request.arrayBuffer()),
					contentType: request.headers.get("content-type") ?? "",
					etag: objectEtag,
				})
				return new Response(null, { headers: { etag: objectEtag } })
			}
			// a removed key must disappear from the next list and GET
			if (request.method === "DELETE") {
				storedFiles.delete(objectKey)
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
		S3_ENDPOINT: `http://127.0.0.1:${bucketServer.port}`,
		S3_BUCKET: bucketName,
		S3_REGION: "us-east-1",
		S3_ACCESS_KEY_ID: crypto.randomUUID(),
		S3_SECRET_ACCESS_KEY: crypto.randomUUID(),
	})
	return {
		files: storedFiles,
		stop: () => {
			bucketServer.stop(true)
			storedFiles.clear()
		},
	}
}

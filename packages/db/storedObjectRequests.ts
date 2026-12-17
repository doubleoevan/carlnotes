import { retryOperation, retryRemoteRead } from "@carlnotes/server/inspectionRetry"

// build the S3 client from env, throwing if any value is unset
export function objectBucket(): Bun.S3Client {
	// every S3_* value is required. a missing one fails loudly
	const { S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = Bun.env
	if (!S3_ENDPOINT || !S3_REGION || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) {
		throw new Error(
			"S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY must be set to store attachments",
		)
	}
	// the endpoint is a configuration, so the same code can target Cloudflare R2, MinIO, or AWS S3
	return new Bun.S3Client({
		endpoint: S3_ENDPOINT,
		region: S3_REGION,
		bucket: S3_BUCKET,
		accessKeyId: S3_ACCESS_KEY_ID,
		secretAccessKey: S3_SECRET_ACCESS_KEY,
	})
}

// retry one remote operation without retaining its key
export function requestStorage<T>(
	operation: string,
	run: (signal: AbortSignal) => Promise<T>,
	signal?: AbortSignal,
): Promise<T> {
	return retryOperation({
		boundary: "storage",
		operation,
		signal,
		run: async (attemptSignal) => {
			// Bound the caller even when the native S3 operation does not accept a signal.
			attemptSignal.throwIfAborted()
			const cancelled = Promise.withResolvers<never>()
			const abort = (): void => cancelled.reject(new Error("Storage request aborted"))
			attemptSignal.addEventListener("abort", abort, { once: true })
			// release the listener on both cancellation and completion
			try {
				return await Promise.race([run(attemptSignal), cancelled.promise])
			} finally {
				attemptSignal.removeEventListener("abort", abort)
			}
		},
	})
}

// sign the current range for every attempt
export function signedRead(key: string, headers: Record<string, string> = {}): Promise<Response> {
	return retryRemoteRead("storage", (signal) =>
		fetch(objectBucket().file(key).presign({ method: "GET", expiresIn: 60 }), {
			headers: { "Accept-Encoding": "identity", ...headers },
			signal,
			redirect: "error",
		}),
	)
}

// restart a broken response only at the first undelivered byte of the same object
export function readObjectStream(
	key: string,
	range?: { start: number; end: number },
	initial?: Response,
): ReadableStream<Uint8Array> {
	// remember the version and cursor across pulls
	let reader = initial?.body?.getReader()
	let etag = initial?.headers.get("etag")
	let nextByteOffset = range?.start ?? 0
	const rangeStartByte = nextByteOffset
	const cancellation = new AbortController()

	// reconnect under a strong validator
	async function openReadStream(signal: AbortSignal): Promise<ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>> {
		const headers = resumeHeaders(nextByteOffset, rangeStartByte, etag, range)
		// validate a resumed response before exposing any more bytes
		const response = await fetch(objectBucket().file(key).presign({ method: "GET", expiresIn: 60 }), {
			headers: { "Accept-Encoding": "identity", ...headers },
			signal,
			redirect: "error",
		})
		const isMatchingRange =
			!headers.Range ||
			(response.status === 206 &&
				response.headers
					.get("Content-Range")
					?.startsWith(`bytes ${nextByteOffset}-${range ? `${range.end - 1}/` : ""}`))
		// reject a mismatched validator or range before resuming.
		if (!response.ok || !response.body || !isMatchingRange || (etag && etag !== response.headers.get("etag"))) {
			await response.body?.cancel()
			throw Object.assign(new Error("Object stream unavailable"), { status: response.status })
		}
		etag = response.headers.get("etag")
		return response.body.getReader()
	}
	// Reopen a failed reader at the next unread byte.
	async function readNextChunk(
		signal: AbortSignal,
	): Promise<{ done: true; value?: unknown } | { done: false; value: Uint8Array }> {
		reader ??= await openReadStream(signal)
		// Cancel an already open response when this pull's own deadline expires.
		const activeReader = reader
		const abort = (): void => {
			void activeReader.cancel(signal.reason).catch(() => {})
		}
		// watch this pull independently of the connection that supplied the reader
		signal.addEventListener("abort", abort, { once: true })
		try {
			const chunk = await activeReader.read()
			signal.throwIfAborted()
			return chunk
		} catch (error) {
			// Forget the failed stream before another attempt.
			reader = undefined
			throw error
		} finally {
			signal.removeEventListener("abort", abort)
		}
	}

	// let a healthy stream live longer than the retry window
	return new ReadableStream({
		async pull(controller) {
			const streamReadResult = await requestStorage("read", readNextChunk, cancellation.signal)
			// Advance the offset only after a successful read.
			if (streamReadResult.done) {
				controller.close()
				return
			}
			nextByteOffset += streamReadResult.value.byteLength
			controller.enqueue(streamReadResult.value)
		},
		cancel: (reason) => {
			// stop both a pending reconnect and its current reader.
			cancellation.abort(reason)
			return reader?.cancel(reason)
		},
	})
}

function resumeHeaders(
	nextByteOffset: number,
	rangeStartByte: number,
	etag: string | null | undefined,
	range?: { start: number; end: number },
): Record<string, string> {
	// never mix different object versions
	if (nextByteOffset > rangeStartByte && (!etag || etag.startsWith("W/"))) {
		throw new Error("Missing strong object version")
	}
	const headers: Record<string, string> = {}
	// Request only the remaining range.
	if (range || nextByteOffset > rangeStartByte) {
		headers.Range = `bytes=${nextByteOffset}-${range ? range.end - 1 : ""}`
	}
	if (etag) {
		headers["If-Match"] = etag
	}

	return headers
}

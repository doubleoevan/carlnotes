import { readProcessTree as readFilmProcessTree } from "../processTree"

export { readFilmProcessTree }

// Bound memory and temporary storage before a film can publish its files.

import { lstat, readdir } from "node:fs/promises"
import { join } from "node:path"

import { toPositiveInteger } from "@carlnotes/server/envSettings"

const MAX_MEMORY_MIB = 6 * 1024
const MAX_DISK_MIB = 1024
const SAMPLE_INTERVAL_MS = 1000
const SAMPLE_TIMEOUT_MS = 5000

// Files can disappear between a directory listing and the next stat as a shot completes.
async function allocatedBytes(path: string, signal: AbortSignal): Promise<number> {
	signal.throwIfAborted()
	try {
		// count the allocated blocks of this entry
		const entry = await lstat(path)
		let bytes = entry.blocks * 512

		// include each directory child in the disk total
		if (entry.isDirectory()) {
			for (const child of await readdir(path)) {
				bytes += await allocatedBytes(join(path, child), signal)
			}
		}
		return bytes
	} catch (error) {
		// ignore files removed while the sample was running
		if ((error as NodeJS.ErrnoException).code === "ENOENT") {
			return 0
		}
		throw error
	}
}

/** Checks resident memory and temporary disk usage within a bounded sampling interval. */
export async function checkVideoRenderResourceLimits(
	pid: number,
	directory: string,
	parent?: AbortSignal,
): Promise<Set<number>> {
	// stop waiting for a slow filesystem call and cancel the process-table read when the sample expires
	const deadline = AbortSignal.timeout(SAMPLE_TIMEOUT_MS)
	const signal = parent ? AbortSignal.any([parent, deadline]) : deadline
	signal.throwIfAborted()
	const stopped = Promise.withResolvers<never>()
	const onAbort = (): void => stopped.reject(signal.reason)
	signal.addEventListener("abort", onAbort, { once: true })
	try {
		const [tree, bytes] = await Promise.race([
			Promise.all([readFilmProcessTree(pid, signal), allocatedBytes(directory, signal)]),
			stopped.promise,
		])
		return checkMeasuredVideoRenderLimits(tree, bytes)
	} finally {
		signal.removeEventListener("abort", onAbort)
	}
}

// compare the completed sample with the render's configured limits
function checkMeasuredVideoRenderLimits(tree: { ids: Set<number>; rss: number }, bytes: number): Set<number> {
	// cap configured limits at the renderer maximums
	const memoryMiB = Math.min(MAX_MEMORY_MIB, toPositiveInteger(Bun.env.TOPIC_VIDEO_MEMORY_LIMIT_MIB, MAX_MEMORY_MIB))
	const diskMiB = Math.min(MAX_DISK_MIB, toPositiveInteger(Bun.env.TOPIC_VIDEO_DISK_LIMIT_MIB, MAX_DISK_MIB))

	// compare resident memory in KiB and disk usage in bytes
	if (tree.rss > memoryMiB * 1024) {
		throw Error(`Film exceeded its ${memoryMiB} MiB memory limit`)
	}
	if (bytes > diskMiB * 1024 * 1024) {
		throw Error(`Film exceeded its ${diskMiB} MiB temporary disk limit`)
	}
	return tree.ids
}

/** Cancels the live encode on exhaustion and waits for the writer to exit before cleanup or publication. */
export async function withVideoRenderResourceLimits<T>(
	directory: string,
	parent: AbortSignal | undefined,
	render: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
	// combine caller cancellation with the renderer limits
	const stop = new AbortController()
	const signal = parent ? AbortSignal.any([parent, stop.signal]) : stop.signal
	let pending: Promise<void> | undefined

	// share an in-flight resource check across timer ticks
	const check = (): Promise<void> => {
		pending ??= checkVideoRenderResourceLimits(process.pid, directory, signal)
			.then(() => undefined)
			.catch((error: unknown) => stop.abort(error))
			.finally(() => {
				// allow the next sample once this check settles
				pending = undefined
			})
		return pending
	}

	// check the limits before starting periodic samples
	signal.throwIfAborted()
	await check()
	signal.throwIfAborted()
	const timer = setInterval(check, SAMPLE_INTERVAL_MS)
	try {
		// verify the final resource usage before returning the render
		const result = await render(signal)
		await pending
		await check()
		signal.throwIfAborted()
		return result
	} catch (error) {
		// propagate a resource or cancellation error first
		signal.throwIfAborted()
		throw error
	} finally {
		// stop sampling and wait for the last check
		clearInterval(timer)
		stop.abort()
		await pending
	}
}

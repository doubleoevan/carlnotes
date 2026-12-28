// split a long document's text into bounded chunks for parallel summarization
import { toPositiveInteger } from "@carlnotes/server/envSettings"

// the most chunks a document splits into, bounding the summarize fan-out. the environment can override it
export const MAX_CHUNKS = toPositiveInteger(Bun.env.MAX_CHUNKS, 8)

// how many characters a chunk aims for, before the max-chunks bound forces larger chunks
export const CHUNK_CHARS = toPositiveInteger(Bun.env.CHUNK_CHARS, 8000)

// bound the total shift of a cut document to one nearby line break
export const MAX_LINE_SHIFT = 256

// split text into at most maxChunks chunks that together cover the whole document
export function chunk(text: string, maxChunks: number, chunkChars: number): string[] {
	// no text is no chunks
	if (!text) {
		return []
	}

	// select the chunk count from the target size, limited to maxChunks, then size the chunks to cover the whole document
	const chunkCount = Math.min(maxChunks, Math.max(1, Math.ceil(text.length / chunkChars)))
	const chunks: string[] = []
	const clipped = text.length > maxChunks * chunkChars
	let start = 0
	for (let remaining = chunkCount; remaining > 1; remaining--) {
		// leave room for all the following rows, including the last part
		const size = clipped ? chunkChars : Math.ceil((text.length - start) / remaining)
		const target = start + size
		const lineEnd = text.lastIndexOf("\n", target - 1) + 1
		// bound the shift against the original cut so early breaks cannot accumulate
		const earliestEnd = clipped
			? (chunkCount - remaining + 1) * chunkChars - MAX_LINE_SHIFT
			: text.length - (remaining - 1) * chunkChars
		const end = lineEnd >= earliestEnd && lineEnd > start + size / 2 ? lineEnd : target
		chunks.push(text.slice(start, end))
		start = end
	}
	// retain the tail and its full-length notice even if the last writer must clip it
	chunks.push(text.slice(start))
	return chunks
}

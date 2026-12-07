// the part of tar-stream 3, which ships no types, that the snapshot writer and its tests use: the extractor read as an
// async iterable of entries, and the packer the tests build crafted archives with
declare module "tar-stream" {
	import type { Readable, Writable } from "node:stream"

	// the types of an entry with content, of a link, and of a device, which the extractor emits
	type FileEntryType = "file" | "contiguous-file" | "directory"
	type LinkEntryType = "link" | "symlink"
	type DeviceEntryType = "character-device" | "block-device" | "fifo"

	// an entry's header: its path, its size in bytes, its type, and a link's target
	export type Headers = {
		name: string
		size?: number
		type?: FileEntryType | LinkEntryType | DeviceEntryType
		linkname?: string | null
		mode?: number
	}

	// one entry of an archive: its header, and its content as a stream
	export type Entry = Readable & { header: Headers }

	// the extractor: a writable stream of tar bytes, read as its entries
	export type Extract = Writable & AsyncIterable<Entry>

	// the packer: a readable stream of tar bytes, to which entries are added
	export type Pack = Readable & {
		entry(header: Headers, content?: string | Uint8Array, callback?: (error?: Error) => void): Writable
		finalize(): void
	}

	export function extract(): Extract
	export function pack(): Pack
}

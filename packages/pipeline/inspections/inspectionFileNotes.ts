import { type InspectionKind, inspectionKinds } from "@carlnotes/contracts/enums"
import {
	FINDING_TYPE_SUBJECTS,
	INSPECTION_KINDS,
	inspectionFindingTypes,
	inspectionSubjects,
} from "@carlnotes/contracts/inspectionKinds"
import type { SourceReaderFile } from "@carlnotes/contracts/sourceReader"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment, loadSecurityConductBlock } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { z } from "zod"
import { withoutCodeFence } from "./codeFence"
import { type FileReadHint, fileReadHints } from "./fileReadHints"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { findSecretValues } from "./secretValues"
import { hasServerPlaceholder } from "./serverPlaceholders"

// Keep the response small enough to validate before encrypting it.
const factText = z.string().trim().min(1).max(480)
const line = z.int().positive()
const facts = z.strictObject({
	line,
	purpose: factText,
	operations: z.array(factText),
	flows: z.array(factText),
	packages: z.array(factText),
})
const lead = z.strictObject({
	kind: z.enum(inspectionKinds),
	subject: z.enum(inspectionSubjects),
	findingType: z.enum(inspectionFindingTypes),
	line,
	strength: z.enum(["strong", "weak"]),
	reason: factText,
})
const response = z.strictObject({ id: z.int().nonnegative(), facts: z.array(facts), leads: z.array(lead) })
export type InspectionFileNote = { facts: z.infer<typeof facts>[]; leads: InspectionLead[] }
export type InspectionLead = z.infer<typeof lead> & { symbol: string }
export type FileInput = {
	path: string
	hash: string
	digest: string
	file: SourceReaderFile
	text: string
	hints: FileReadHint[]
	kinds: InspectionKind[]
}
export type FileRange = { input: FileInput; start: number; lines: string[]; declarations: number[]; bytes: number }
export const FILE_BATCH_BYTES = 50_000
const MAX_BATCH_UNITS = 350

/** Hash the exact authorized inputs, without a Topic, route, scope or incidental batch neighbor. */
export function evidenceDigest(value: unknown): string {
	return Bun.SHA256.hash(JSON.stringify(value), "hex")
}

/** Resolve the reusable part of the read before looking up notes. */
export async function fileReadPrompt(
	opus: boolean,
	selectedKind?: InspectionKind,
): Promise<{ system: string; kinds: InspectionKind[]; identity: string; placeholders: string }> {
	const kinds = inspectionKinds.filter(
		(kind) => (!selectedKind || selectedKind === kind) && (opus || kind !== "security"),
	)
	const roster = kinds.map((kind) => [
		kind,
		Object.fromEntries(INSPECTION_KINDS[kind].findingTypes.map((type) => [type, FINDING_TYPE_SUBJECTS[type]])),
	])
	const { template, registryPrompt } = await fetchPromptTemplate("read-inspection-files")
	const conduct = opus ? await loadSecurityConductBlock("security") : ""
	// Bind both the registry version and expanded body to discovery.
	const system = writePrompt(template, {}, { roster: JSON.stringify(roster), conduct })
	const placeholders = await loadPromptFragment("inspection-server-placeholders")
	return { system, kinds, placeholders, identity: evidenceDigest([registryPrompt, template, system]) }
}

/** Index only candidates obtained without any other file in the resolver. */
export function fileInputs(
	source: InspectionSourceRead,
	masked: Map<string, string>,
	prompt: Awaited<ReturnType<typeof fileReadPrompt>>,
	reader: string,
): FileInput[] {
	const byPath = new Map<string, FileReadHint[]>()
	// Exclude every check outside this reader's roster.
	for (const [kind, hint] of source.localHints ?? []) {
		if (prompt.kinds.includes(kind)) {
			byPath
				.getOrInsertComputed(hint.path, () => [])
				.push({ kind, line: hint.line, check: hint.checkName, subject: hint.subject })
		}
	}
	// Refuse incomplete syntax rather than caching it as a negative observation.
	const missing = new Set(source.unreadPaths)
	return source.map.files.flatMap((file) => {
		const text = masked.get(file.path)
		if (text === undefined || missing.has(file.path)) {
			return []
		}
		// Sort independently of the order of parser threads.
		const hints = [...(byPath.get(file.path) ?? []), ...fileReadHints(file, text, prompt.kinds)].sort((first, second) =>
			JSON.stringify(first).localeCompare(JSON.stringify(second)),
		)
		const digest = evidenceDigest([
			1,
			"mask-2",
			reader,
			file.hash,
			file.language,
			prompt.identity,
			...(hasServerPlaceholder(text) ? [prompt.placeholders] : []),
			prompt.kinds,
			evidenceDigest(text),
			hints,
			declaredLines(file),
		])
		return [{ path: file.path, hash: file.hash, digest, file, text, hints, kinds: prompt.kinds }]
	})
}

function declaredLines(file: SourceReaderFile): number[] {
	return [
		...new Set([
			1,
			...file.symbols
				.filter((symbol) => symbol.kind === "function" || symbol.kind === "method")
				.map((symbol) => symbol.line),
		]),
	].sort((firstLine, secondLine) => firstLine - secondLine)
}

/** Partition oversized files at line boundaries without repeating any text. */
function fileRanges(input: FileInput): FileRange[] {
	const lines = input.text.split("\n")
	const declarations = declaredLines(input.file)
	const ranges: FileRange[] = []
	let start = 1,
		bytes = 0
	function finish(end: number): void {
		ranges.push({
			input,
			start,
			lines: lines.slice(start - 1, end),
			declarations: declarations.filter((line) => line >= start && line <= end),
			bytes,
		})
		start = end + 1
		bytes = 0
	}
	// Extend a batch by whole lines only.
	for (const [index, text] of lines.entries()) {
		const size = Buffer.byteLength(text) + 1
		if (bytes && bytes + size > FILE_BATCH_BYTES) {
			finish(index)
		}
		bytes += size
	}
	// Flush the final whole line, including a trailing blank.
	finish(lines.length)
	return ranges
}

/** Pack disjoint ranges in stable order and reserve output space for dense declarations. */
export function fileBatches(inputs: FileInput[]): FileRange[][] {
	const batches: FileRange[][] = []
	let batch: FileRange[] = [],
		bytes = 0,
		units = 0
	for (const range of inputs.flatMap(fileRanges)) {
		const size = range.declarations.length + range.input.hints.length + 1
		if (batch.length && (bytes + range.bytes > FILE_BATCH_BYTES || units + size > MAX_BATCH_UNITS)) {
			batches.push(batch)
			batch = []
			bytes = units = 0
		}
		// Preserve every input, including an empty file.
		batch.push(range)
		bytes += range.bytes
		units += size
	}
	return batch.length ? [...batches, batch] : batches
}

// Report only a closed category. Never send back rejected values or provider error messages.
type NoteError =
	| "jsonArray"
	| "missingId"
	| "duplicateId"
	| "fields"
	| "declarations"
	| "leadLocationOrType"
	| "privateText"
export type FileNoteErrors = Map<FileRange, NoteError>

/** Send no path, owner, repository, labels or other file's context. */
export function filePayload(
	batch: FileRange[],
	errors?: FileNoteErrors,
): {
	id: number
	language: SourceReaderFile["language"]
	declarations: number[]
	hints: FileReadHint[]
	source: string
	previousError?: NoteError
}[] {
	return batch.map((range, id) => {
		const { input, start, lines, declarations } = range
		// Retain feedback by range even when the retry assigns it a different id.
		const previousError = errors?.get(range)
		return {
			id,
			language: input.file.language,
			declarations,
			hints: input.hints.filter((hint) => hint.line >= start && hint.line < start + lines.length),
			// Include only the current range and its own validation status.
			source: lines.map((text, index) => `${String(start + index)} ${text}`).join("\n"),
			...(previousError ? { previousError } : {}),
		}
	})
}

/** Bind each site to its innermost enclosing declaration. */
export function enclosingSymbol(file: SourceReaderFile, location: number): string {
	const symbol = file.symbols
		.filter((item) => (item.startLine ?? item.line) <= location && item.endLine >= location)
		.sort(
			(firstSymbol, secondSymbol) => secondSymbol.line - firstSymbol.line || firstSymbol.endLine - secondSymbol.endLine,
		)[0]
	return symbol?.name ?? "<module>"
}

// Report the first failed rule without retaining rejected prose.
function hasPrivateText(value: string): boolean {
	return findSecretValues(value).length > 0 || /••••|(?:private-server|path)-[a-f\d]{8}/i.test(value)
}

// Check prose before and after cleanup, even when a copied line will be removed.
function cleanNote({ facts, leads }: z.infer<typeof response>, sourceLines: string[]): NoteError | undefined {
	function noteProse(): string {
		return [
			...facts.flatMap((fact) => [fact.purpose, ...fact.operations, ...fact.flows, ...fact.packages]),
			...leads.map((item) => item.reason),
		].join("\n")
	}
	const originalProse = noteProse()
	if (hasPrivateText(originalProse) || hasPrivateText(originalProse.replace(/[\x60{}]|=>/g, ""))) {
		return "privateText"
	}
	// Remove complete copies before stripping their punctuation. Preserve independent observations.
	function cleanProse(value: string): string {
		let text = value
		for (const line of sourceLines) {
			text = text.replaceAll(line, " ")
		}
		// Check again for copies that marks or whitespace concealed.
		text = text
			.replace(/[\x60{}]|=>|;\s*$/gm, " ")
			.replace(/\s+/g, " ")
			.trim()
		// Discard any now-visible copy.
		for (const line of sourceLines) {
			text = text.replaceAll(line, " ")
		}
		return text.trim()
	}
	// Keep the declaration and the lead location even when none of the prose survives.
	for (const fact of facts) {
		fact.purpose = cleanProse(fact.purpose) || `See declaration on line ${fact.line}`
		fact.operations = fact.operations.map(cleanProse).filter(Boolean)
		fact.flows = fact.flows.map(cleanProse).filter(Boolean)
		fact.packages = fact.packages.map(cleanProse).filter(Boolean)
	}
	// Preserve each independent lead even when the reader copied its entire reason.
	for (const lead of leads) {
		lead.reason = cleanProse(lead.reason) || `Check the operation on line ${lead.line}`
	}
	return hasPrivateText(noteProse()) ? "privateText" : undefined
}

function validateFileNote(
	range: FileRange,
	note: z.infer<typeof response>,
	sourceLines: string[],
): NoteError | undefined {
	// Check facts and each independent lead before accepting the unit.
	const { facts, leads } = note
	const locations = facts.map((fact) => fact.line).sort((firstLine, secondLine) => firstLine - secondLine)
	if (JSON.stringify(locations) !== JSON.stringify(range.declarations)) {
		return "declarations"
	}
	// Reject a lead whose type or subject does not belong to the permitted list.
	if (
		leads.some(
			(item) =>
				!range.input.kinds.includes(item.kind) ||
				!INSPECTION_KINDS[item.kind].findingTypes.includes(item.findingType) ||
				FINDING_TYPE_SUBJECTS[item.findingType] !== item.subject ||
				item.line < range.start ||
				item.line >= range.start + range.lines.length,
		)
	) {
		return "leadLocationOrType"
	}
	return cleanNote(note, sourceLines)
}

// Recover a premature outer bracket only between complete, uniquely numbered records.
function decodeBatch(text: string, count: number): unknown {
	try {
		return JSON.parse(text)
	} catch {
		const split = /\}\]\s*,\s*(?=\{\s*"id"\s*:\s*\d+\s*,)/g
		if (!split.test(text)) {
			return null
		}
		// Never complete truncated content or edit a string, field, line number or verdict.
		try {
			const batchNotes: unknown = JSON.parse(text.replace(split, "},"))
			if (!Array.isArray(batchNotes) || batchNotes.length !== count) {
				return null
			}
			// Require every original identifier once before validating any note.
			const noteIds = new Set(batchNotes.map((row) => row?.id))
			return batchNotes.every((_, index) => noteIds.has(index)) ? batchNotes : null
		} catch {
			return null
		}
	}
}

/** Clean copied source and reject missing declarations, out-of-scope types, secrets and duplicate ids independently. */
export function parseFileNotes(
	batch: FileRange[],
	text: string,
	errors?: FileNoteErrors,
): Map<number, InspectionFileNote> {
	errors?.clear()
	const valid = new Map<number, InspectionFileNote>()
	const sourceLines = batch
		.flatMap((range) =>
			range.lines
				.map((sourceLine) => sourceLine.trim())
				.filter((line) => line.length >= 24 || (line.length >= 5 && /[(){};=]|^(return|import|export)\b/.test(line))),
		)
		.sort((firstLine, secondLine) => secondLine.length - firstLine.length)
	const batchNotes = decodeBatch(withoutCodeFence(text), batch.length)
	// Distinguish a malformed message from a missing file.
	if (!Array.isArray(batchNotes)) {
		for (const range of batch) {
			errors?.set(range, "jsonArray")
		}
		return valid
	}
	// Reject duplicates even when just one copy is valid.
	const notesById = Map.groupBy(batchNotes, (row) => row?.id)
	for (const [id, range] of batch.entries()) {
		const replies = notesById.get(id)
		if (replies?.length !== 1) {
			errors?.set(range, replies ? "duplicateId" : "missingId")
			continue
		}
		// Require the full shape before looking up type ownership.
		const parsed = response.safeParse(replies[0])
		if (!parsed.success) {
			errors?.set(range, "fields")
			continue
		}
		const { facts, leads } = parsed.data
		// Discard only the rejected note and preserve its failure category.
		const error = validateFileNote(range, parsed.data, sourceLines)
		if (error) {
			errors?.set(range, error)
			continue
		}
		// Bind each validated line to the declaration in the parser map.
		valid.set(id, {
			facts,
			leads: leads.map((item) => ({ ...item, symbol: enclosingSymbol(range.input.file, item.line) })),
		})
	}
	return valid
}

/** Accept disjoint facts only when every required range is present, in source order. */
export function joinFileNote(
	input: FileInput,
	parts: Record<number, InspectionFileNote>,
): InspectionFileNote | undefined {
	const ranges = fileRanges(input)
	const orderedNotes = ranges.map(({ start }) => parts[start]).filter((part) => part !== undefined)
	if (orderedNotes.length !== Object.keys(parts).length || orderedNotes.length !== ranges.length) {
		return
	}
	return { facts: orderedNotes.flatMap((part) => part.facts), leads: orderedNotes.flatMap((part) => part.leads) }
}

import { inspectionOpusVersion } from "@carlnotes/contracts/inspectionProviders"
import { inspectionGrant } from "@carlnotes/db/inspectionExecution"
import { claimFileNotes, type FileClaim, type FileNoteScope } from "@carlnotes/db/inspectionFileNotes"
import { listStoredObjectPage } from "@carlnotes/db/store"
import { inspectionCallContext } from "@carlnotes/models/inspectionCallContext"
import { findingDecisionModel } from "@carlnotes/models/inspectionDecisionModel"
import { currentInspectionModel, withInspectionStep } from "@carlnotes/models/inspectionModelCalls"
import { configuredModelId } from "@carlnotes/models/litellmProxy"
import { readInspectionModelPrices } from "@carlnotes/models/models"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { shouldStopFindingPass } from "./analyzeInspectionLeads"
import {
	evidenceDigest,
	type FileInput,
	type FileNoteErrors,
	type FileRange,
	fileBatches,
	fileInputs,
	fileReadPrompt,
	type InspectionFileNote,
	joinFileNote,
} from "./inspectionFileNotes"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import { addInspectionFindingTurnUsage } from "./inspectionFindingTurn"
import { toSnapshotKey } from "./inspectionSnapshot"
import { readFileBatch } from "./readFileBatch"

async function snapshotScope(options: InspectionFinderOptions): Promise<FileNoteScope | undefined> {
	const pinnedInspection = options.pinned
	if (!pinnedInspection) {
		return
	}
	const snapshotKey = toSnapshotKey(pinnedInspection)
	const objectPage = await listStoredObjectPage(snapshotKey)
	const snapshotObject = objectPage.objects.find((item) => item.key === snapshotKey)
	// Never create a new retention window on lookup.
	if (!snapshotObject?.lastModified) {
		throw Error("Inspection snapshot unavailable for note retention")
	}
	return {
		ownerId: pinnedInspection.ownerId,
		topicId: pinnedInspection.topicId,
		githubRepositoryId: pinnedInspection.repository.githubRepositoryId,
		inspectionId: pinnedInspection.inspectionId,
		snapshot: Bun.SHA256.hash(snapshotKey, "hex"),
		expiresAt: new Date(snapshotObject.lastModified.getTime() + 90 * 86400000),
	}
}

type Discovery = { notes: Map<string, InspectionFileNote>; digests: Map<string, string>; writes: Set<string> }

/** Resolve identical inputs in digest order to avoid circular waits between kinds. */
export async function discoverInspectionFiles(options: InspectionFinderOptions): Promise<Discovery> {
	const { pass } = options
	const scope = await snapshotScope(options)
	const { modelId, prompt, inputs: allInputs } = await resolveInputs(options)
	const inputs = selectedInputs(options, allInputs)
	// Accept only a complete frozen read from an offline fixture runner.
	if (options.frozenRead && !options.pinned) {
		const notes = new Map<string, InspectionFileNote>()
		for (const input of inputs) {
			const note = options.frozenRead.get(input.path)
			if (!note) {
				throw Error("Missing frozen fixture file")
			}
			// Bind the verified input to its fixture path.
			notes.set(input.path, note)
		}
		pass.coveredPaths = [...notes.keys()]
		return { notes, digests: new Map(inputs.map((input) => [input.path, input.digest])), writes: new Set() }
	}
	// Keep claims and accepted notes separate from paths.
	const inputsByDigest = new Map(inputs.map((input) => [input.digest, input]))
	const notesByKey = new Map<string, InspectionFileNote>()
	const claims = new Map<string, FileClaim>()
	const writes = new Set<string>(pass.writtenDigests ?? [])
	const missing: FileInput[] = []
	const state = { options, scope, claims, writes, notesByKey, modelId, system: prompt.system }
	await claimMissing(state, inputsByDigest, missing)
	// Preserve the original estimate across activity retries.
	pass.usage.initialEstimateCents ??= options.pinned?.readEstimateCents ?? undefined
	pass.usage.missingBytes ??= missing.reduce((total, file) => total + file.file.bytes, 0)
	pass.usage.reusedNotes ??= notesByKey.size
	await readMissing(state, missing)
	// Make accepted notes available to this pair's next revision.
	if (!options.pinned && options.fixturePair) {
		options.fixturePair.notes = new Map([...options.fixturePair.notes, ...notesByKey])
	}
	// Rebind identical content to every permitted path without repeating payment.
	const notes = new Map<string, InspectionFileNote>()
	for (const input of inputs) {
		const note = notesByKey.get(input.digest)
		if (note) {
			notes.set(input.path, note)
		}
	}
	// Publish distinct input and visible path counts separately.
	pass.usage.writtenNotes ??= 0
	pass.coveredPaths = [...notes.keys()]
	return { notes, digests: new Map(inputs.map((input) => [input.path, input.digest])), writes }
}

function selectedInputs(options: InspectionFinderOptions, allInputs: FileInput[]): FileInput[] {
	const sample = !options.pinned && options.fixturePair?.samplePaths
	return sample ? allInputs.filter((input) => sample.has(input.path)) : allInputs
}

type ReadState = {
	options: InspectionFinderOptions
	scope?: FileNoteScope
	claims: Map<string, FileClaim>
	writes: Set<string>
	notesByKey: Map<string, InspectionFileNote>
	modelId: string
	system: string
}

function reuseFixtureNotes(state: ReadState, inputsByDigest: Map<string, FileInput>, missing: FileInput[]): void {
	const { options } = state
	// Reuse only this fixture's completed predecessor, under the production input digest.
	const pair = options.pinned ? undefined : options.fixturePair
	for (const [digest, input] of inputsByDigest) {
		// Bind a hit without claiming a second read.
		const note = pair?.notes.get(digest)
		if (note) {
			state.notesByKey.set(digest, note)
		} else {
			missing.push(input)
		}
	}
}

async function claimMissing(
	state: ReadState,
	inputsByDigest: Map<string, FileInput>,
	missing: FileInput[],
): Promise<void> {
	const { scope, options } = state
	const { pass } = options
	if (!scope) {
		reuseFixtureNotes(state, inputsByDigest, missing)
		// Skip live claims for every fixture.
		return
	}
	// Bound the wait by the current attempt.
	const deadline = new Date(
		Math.min(inspectionAttempt.getStore()?.deadline ?? Infinity, pass.passDeadlineAt ?? Infinity),
	)
	// Claim in stable order. Wait only for the other Inspection's active attempt.
	const digests = [...inputsByDigest.keys()].sort()
	// Release the transaction between a wait and the next claim.
	const firstPollMs = 250
	let delayMs = firstPollMs
	let cursor = 0
	while (cursor < digests.length && !(await shouldStopFindingPass(options))) {
		const batch = digests.slice(cursor, cursor + 256)
		const results = await claimFileNotes(scope, batch, deadline)
		for (const digest of batch) {
			// Resolve results in input order.
			const claimResult = requiredEntry(results, digest)
			// Wait at the first blocked input even if the storage order changes.
			if (claimResult.status === "wait") {
				await Bun.sleep(delayMs)
				delayMs = Math.min(delayMs * 2, 1000)
				break
			}
			// Keep each generation paired with its original masked input.
			const input = requiredEntry(inputsByDigest, digest)
			if (claimResult.status === "hit") {
				state.notesByKey.set(digest, claimResult.note as InspectionFileNote)
			} else {
				state.claims.set(digest, claimResult.claim)
				missing.push(input)
			}
			// Advance only after receiving either evidence or a claim.
			cursor++
			delayMs = firstPollMs
		}
	}
}

async function readMissing(state: ReadState, missing: FileInput[]): Promise<void> {
	const { system, modelId, writes, options } = state
	const { inspectionKind, pass, signal, litellmApiKey } = options
	pass.fileParts ??= {}
	const rangesByDigest = pass.fileParts
	pass.fileFailures ??= {}
	const failures = pass.fileFailures
	// Exclude closed ranges on every resume.
	function needsRead({ input, start }: FileRange): boolean {
		return !rangesByDigest[input.digest]?.[start] && (failures[input.digest]?.[start] ?? 0) < 2
	}
	// Skip paid ranges when the activity resumes.
	const batches = fileBatches(missing)

	for (const batch of batches) {
		const errors: FileNoteErrors = new Map()
		let pendingRanges = batch.filter(needsRead)
		// Retry only omissions after the previous receipt settled.
		while (pendingRanges.length) {
			if (await shouldStopFindingPass(options)) {
				break
			}
			const step = pass.step + 1
			await withInspectionStep(
				"fileRead",
				async () => {
					const batchResult = await readFileBatch({
						inspectionKind,
						system,
						batch: pendingRanges,
						errors,
						litellmApiKey,
						signal,
					})
					// Account for the response even when none of its records is usable.
					const receipt = inspectionCallContext.getStore()?.completed
					pass.step = step
					pass.spentDollars += batchResult.dollars
					pass.usage.discoveryMicros = (pass.usage.discoveryMicros ?? 0) + Math.round(batchResult.dollars * 1e6)
					pass.usage = addInspectionFindingTurnUsage(pass.usage, batchResult.message)
					// A fallback must never publish under a different reader's name.
					const readerMatches = !receipt || receipt.modelId === modelId || modelId.endsWith(`/${receipt.modelId}`)
					pendingRanges = acceptRanges(state, pendingRanges, readerMatches ? batchResult.notes : new Map())

					// Count only settled attempts, including those before an activity restart.
					for (const { input, start } of pendingRanges) {
						const failed = failures[input.digest] ?? {}
						failures[input.digest] = failed
						failed[start] = (failed[start] ?? 0) + 1
					}
					// Send only ranges still entitled to another attempt.
					pendingRanges = pendingRanges.filter(needsRead)
					pass.usage.writtenNotes = writes.size
					pass.writtenDigests = [...writes]
					await options.savePass(pass, batchResult.dollars)
				},
				step,
			)
		}
		// Respect an ending written during a read.
		if (pass.ending) {
			break
		}
	}
}

function acceptRanges(
	state: ReadState,
	pendingRanges: FileRange[],
	accepted: Map<number, InspectionFileNote>,
): FileRange[] {
	const { scope, claims, notesByKey, writes, options } = state
	const { pass } = options
	const rangesByDigest = pass.fileParts
	if (!rangesByDigest) {
		throw Error("Missing range state")
	}
	// Retain only the unanswered ranges for the next turn.
	const unresolved = []
	for (const [index, range] of pendingRanges.entries()) {
		const digest = range.input.digest
		const rangeNote = accepted.get(index)
		if (!rangeNote) {
			unresolved.push(range)
			continue
		}
		// Store a disjoint response before trying to assemble the file.
		rangesByDigest[digest] ??= {}
		const ranges = rangesByDigest[digest]
		ranges[range.start] = rangeNote
		// Assemble each complete input once, including large split files.
		const note = joinFileNote(range.input, ranges)
		if (!note) {
			continue
		}
		// Save complete evidence once, even after a missing earlier range arrives last.
		notesByKey.set(digest, note)
		writes.add(digest)
		if (!options.pinned) {
			options.fixturePair?.notes.set(digest, note)
		}
		// Publish behind the original claim in the receipt transaction.
		const claim = claims.get(digest)
		if (scope && claim) {
			pass.fileNoteWrites ??= []
			pass.fileNoteWrites.push({ scope, claim, note })
		}
		delete rangesByDigest[digest]
	}

	return unresolved
}

async function resolveInputs({ pass, inspectionKind, modelFiles, sourceRead }: InspectionFinderOptions): Promise<{
	modelId: string
	prompt: Awaited<ReturnType<typeof fileReadPrompt>>
	inputs: FileInput[]
}> {
	const callContext = inspectionCallContext.getStore()
	const grant =
		callContext?.inspectionPayer === "customer" ? await inspectionGrant(callContext.inspectionId) : undefined
	const modelId = grant?.modelId ?? configuredModelId(await readInspectionModelPrices(inspectionKind, "fullRead"))
	if (!modelId || (callContext?.inspectionPayer === "customer" && !grant)) {
		throw Error("Missing reader deployment")
	}
	// Resolve the exact provider and permitted roster before looking up evidence.
	const reader = [grant?.credential.provider ?? "platform", modelId].join("/")
	const opus = currentInspectionModel(inspectionKind) === "anthropicStandard" && !!inspectionOpusVersion(modelId)
	if (inspectionKind === "security" && !opus) {
		throw Error("Security requires Opus")
	}
	const prompt = await fileReadPrompt(opus)
	// Bind both deployments to the saved rate history.
	const inputs = fileInputs(sourceRead, modelFiles, prompt, reader)
	pass.usage.fileRoute = evidenceDigest([
		reader,
		prompt.identity,
		findingDecisionModel(inspectionKind),
		callContext?.inspectionPayer ?? "platform",
		inspectionKind,
	])
	return { modelId, prompt, inputs }
}

function requiredEntry<T>(entries: ReadonlyMap<string, T>, digest: string): T {
	const entry = entries.get(digest)
	if (entry === undefined) {
		throw Error("Missing file input or claim result")
	}
	return entry
}

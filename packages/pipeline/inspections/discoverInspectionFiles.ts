import { inspectionOpusVersion } from "@carlnotes/contracts/inspectionProviders"
import { inspectionGrant } from "@carlnotes/db/inspectionExecution"
import {
	claimFileNotes,
	type FileClaim,
	type FileNoteScope,
	releaseFileClaims,
} from "@carlnotes/db/inspectionFileNotes"
import { listStoredObjectPage } from "@carlnotes/db/store"
import { inspectionCallContext } from "@carlnotes/models/inspectionCallContext"
import { findingDecisionModel } from "@carlnotes/models/inspectionDecisionModel"
import { currentInspectionModel, withInspectionStep } from "@carlnotes/models/inspectionModelCalls"
import { configuredModelId } from "@carlnotes/models/litellmProxy"
import { readInspectionModelPrices } from "@carlnotes/models/models"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { shouldStopFindingPass } from "./analyzeInspectionLeads"
import { toEarlierModelByPath } from "./earlierModelReads"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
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
import { type FileRequests, runFileRequests } from "./parallelFileRequests"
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
		ownerId: pinnedInspection.billedUserId,
		topicId: pinnedInspection.topicId,
		githubRepositoryId: pinnedInspection.repository.githubRepositoryId,
		inspectionId: pinnedInspection.inspectionId,
		snapshot: Bun.SHA256.hash(snapshotKey, "hex"),
		expiresAt: new Date(snapshotObject.lastModified.getTime() + 90 * 86400000),
	}
}

type Discovery = {
	notes: Map<string, InspectionFileNote>
	digests: Map<string, string>
	writes: Set<string>
	// the unselected files that an earlier model read last. this read leaves each of these files alone
	earlierModelPaths: Set<string>
}

/** Resolve identical inputs in digest order to avoid circular waits between kinds. */
export async function discoverInspectionFiles(options: InspectionFinderOptions): Promise<Discovery> {
	const { pass } = options
	const scope = await snapshotScope(options)
	const { modelId, prompt, inputs: allInputs } = await resolveInputs(options)
	const earlierModelPaths = listEarlierModelPaths(options)
	const inputs = selectedInputs(options, allInputs).filter((input) => !earlierModelPaths.has(input.path))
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
		pass.coveredPaths = [...notes.keys(), ...earlierModelPaths]
		return {
			notes,
			digests: new Map(inputs.map((input) => [input.path, input.digest])),
			writes: new Set(),
			earlierModelPaths,
		}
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
	await releaseGivenUpFiles(state)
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
	// Publish distinct input and visible path counts separately. Count the files that an earlier model read as covered.
	pass.usage.writtenNotes ??= 0
	pass.coveredPaths = [...notes.keys(), ...earlierModelPaths]
	return { notes, digests: new Map(inputs.map((input) => [input.path, input.digest])), writes, earlierModelPaths }
}

// List the unselected files that an earlier model read last. This read pays for none of these files.
function listEarlierModelPaths({
	readMode,
	prior: priorRead,
	aiModelAlias,
	snapshotFiles,
	selectedPaths,
}: InspectionFinderOptions): Set<string> {
	if (readMode !== "incremental" || !aiModelAlias) {
		return new Set()
	}
	const earlierModelByPath = toEarlierModelByPath({
		priorRead,
		aiModelAlias,
		filePaths: snapshotFiles.keys(),
		selectedPaths: selectedPaths ?? [],
	})
	return new Set(earlierModelByPath.keys())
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
	// Claim in stable order. Wait only for the other Inspection's active attempt, and never for a file given up before.
	const digests = [...inputsByDigest.keys()].filter((digest) => !isFileGivenUp(pass, digest)).sort()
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
	const { pass } = state.options
	pass.fileParts ??= {}
	pass.fileFailures ??= {}
	// Skip paid and closed ranges when the activity resumes. Keep each batch's errors for its next request.
	const batches = fileBatches(missing)
		.map((ranges) => ({ ranges: ranges.filter((range) => needsRead(state, range)), errors: new Map() }))
		.filter((batch) => batch.ranges.length)
	await runFileRequests(state.options, batches, (batch, requests) => readBatch(state, batch, requests))
}

// Exclude finished files, paid ranges and files that the pass has given up.
function needsRead({ options: { pass }, notesByKey }: ReadState, { input: { digest }, start }: FileRange): boolean {
	return !notesByKey.has(digest) && !pass.fileParts?.[digest]?.[start] && !isFileGivenUp(pass, digest)
}

/**
 * Returns whether the pass has given up a file, because one of its ranges failed twice.
 */
export function isFileGivenUp({ fileFailures }: InspectionFindingPassCheckpoint, digest: string): boolean {
	return Object.values(fileFailures?.[digest] ?? {}).some((failedAttemptCount) => failedAttemptCount >= 2)
}

// Let another Inspection read the files that this pass has given up. None of their requests is open after the read.
async function releaseGivenUpFiles({ scope, options: { pass } }: ReadState): Promise<void> {
	const givenUpDigests = Object.keys(pass.fileFailures ?? {}).filter((digest) => isFileGivenUp(pass, digest))
	if (scope && givenUpDigests.length) {
		await releaseFileClaims(scope, givenUpDigests)
	}
}

// Retry only omissions after the previous receipt settled.
async function readBatch(
	state: ReadState,
	{ ranges, errors }: { ranges: FileRange[]; errors: FileNoteErrors },
	requests: FileRequests,
): Promise<void> {
	const { system, modelId, options } = state
	const { inspectionKind, signal, litellmApiKey } = options
	let batch = ranges.filter((range) => needsRead(state, range))
	while (batch.length && !(await requests.shouldStop())) {
		await requests.send((step) =>
			withInspectionStep(
				"fileRead",
				async () => {
					const batchResult = await readFileBatch({ inspectionKind, system, batch, errors, litellmApiKey, signal })
					// A fallback must never publish under a different reader's name.
					const receipt = inspectionCallContext.getStore()?.completed
					const readerMatches = !receipt || receipt.modelId === modelId || modelId.endsWith(`/${receipt.modelId}`)
					const notes = readerMatches ? batchResult.notes : new Map<number, InspectionFileNote>()
					// Account for the response even when none of its records is usable.
					await requests.saveResponse(batchResult.dollars, (nextPass) => {
						nextPass.usage = addInspectionFindingTurnUsage(nextPass.usage, batchResult.message)
						nextPass.usage.discoveryMicros =
							(nextPass.usage.discoveryMicros ?? 0) + Math.round(batchResult.dollars * 1e6)
						acceptRanges(state, nextPass, batch, notes)
					})
				},
				step,
			),
		)
		// Send only ranges still entitled to another attempt.
		batch = batch.filter((range) => needsRead(state, range))
	}
}

// Add the accepted ranges to the next checkpoint and count each unanswered one.
function acceptRanges(
	state: ReadState,
	nextPass: InspectionFindingPassCheckpoint,
	batch: FileRange[],
	accepted: Map<number, InspectionFileNote>,
): void {
	const { scope, claims, notesByKey, writes, options } = state
	const fileParts = { ...nextPass.fileParts }
	const fileFailures = { ...nextPass.fileFailures }
	const fileNoteWrites = [...(nextPass.fileNoteWrites ?? [])]
	for (const [index, { input, start }] of batch.entries()) {
		const { digest } = input
		const rangeNote = accepted.get(index)
		// Count only settled attempts, including those before an activity restart.
		if (!rangeNote) {
			const failedAttemptCount = fileFailures[digest]?.[start] ?? 0
			fileFailures[digest] = { ...fileFailures[digest], [start]: failedAttemptCount + 1 }
			continue
		}
		// Store a disjoint response before trying to assemble the file.
		const rangeNotes = { ...fileParts[digest], [start]: rangeNote }
		fileParts[digest] = rangeNotes
		// Assemble each complete input once, including large split files.
		const note = joinFileNote(input, rangeNotes)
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
			fileNoteWrites.push({ scope, claim, note })
		}
		delete fileParts[digest]
	}
	// Replace the records. An earlier checkpoint that shares the old ones can still be on its way to the store.
	Object.assign(nextPass, { fileParts, fileFailures, writtenDigests: [...writes] })
	nextPass.usage.writtenNotes = writes.size
	if (fileNoteWrites.length) {
		nextPass.fileNoteWrites = fileNoteWrites
	}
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

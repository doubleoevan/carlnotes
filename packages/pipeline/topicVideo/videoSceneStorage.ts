// Each episode owns one private plan per chapter. Episode removal enumerates the same keys.
import { randomUUID } from "node:crypto"
import { setTimeout as wait } from "node:timers/promises"
import { attachmentExists, getAttachmentBytes, uploadAttachment } from "@carlnotes/db/store"
import { readTopicVideoScenePlansHash, toTopicVideoScenePlanKey } from "@carlnotes/db/topicVideoKeys"
import type { VideoSceneSource } from "./topicVideoImageCheck"
import { withTopicVideoLock } from "./topicVideoLock"
import type { VideoChapterImages, VideoSegmentImage } from "./videoParts"
import {
	checkRetainedScenePictures,
	resolveSavedVideoScenePlan,
	sha256Hash,
	toStoredVideoScenePlan,
	toVideoScenePlansHash,
	type VideoScenePlan,
	verifyVideoScenePlan,
} from "./videoScenePlan"
import type { VideoSegment } from "./videoTimeline"

type Reservation = { plan: VideoScenePlan; until: number; attempt: string }
type PlanDecision =
	| { status: "ready"; plan: VideoScenePlan }
	| { status: "wait" }
	| { status: "select"; reservation: Reservation }
type PlanUpdate<T> = (stored: string | null) => { result: T; save?: VideoScenePlan | Reservation }
const PLANNING_WINDOW_MS = 150_000

/**
 * Reserves one planner call per input and replays its decision for every competing render or retry.
 */
export async function saveVideoScenePlan(
	expected: VideoScenePlan,
	isRetry: boolean,
	selectAnimation?: () => Promise<NonNullable<VideoScenePlan["pictureAnimations"]>>,
	signal?: AbortSignal,
): Promise<VideoScenePlan> {
	// Resolve a completed plan or wait outside the transaction for the render that owns the planner.
	for (;;) {
		signal?.throwIfAborted()
		// reserve the chapter under its lock
		const decision = await updatePlan<PlanDecision>(expected, (stored) => {
			signal?.throwIfAborted()
			return reserveChapterAnimation(stored, expected, isRetry, !!selectAnimation, Date.now())
		})
		// return an available plan
		if (decision.status === "ready") {
			return decision.plan
		}
		// wait for another reservation to finish
		if (decision.status === "wait") {
			await wait(1000, undefined, { signal })
			continue
		}

		// Save even an empty selection. An abandoned reservation settles on its original montage.
		const reservation = serializeScenePlan(decision.reservation)
		try {
			signal?.throwIfAborted()
			// select and validate animation regions
			const regions = (await selectAnimation?.()) ?? []
			const selected = regions.length
				? verifyVideoScenePlan({ ...expected, pictureAnimations: regions }, expected)
				: expected
			return await updatePlan(expected, (stored) => {
				// recheck ownership before saving
				signal?.throwIfAborted()
				if (stored === reservation) {
					return { result: selected, save: selected }
				}
				// require the competing plan before validating it
				if (!stored) {
					throw Error("The episode no longer owns this video scene")
				}
				return { result: verifyVideoScenePlan(JSON.parse(stored), expected) }
			})
		} catch (error) {
			// Release competing renders immediately and preserve any decision another attempt already saved.
			await updatePlan(expected, (stored) => ({
				result: undefined,
				...(stored === reservation ? { save: expected } : {}),
			}))
			throw error
		}
	}
}

/**
 * Resolves a saved selection or elects one render to plan animation for the current chapter.
 */
export function reserveChapterAnimation(
	stored: string | null,
	expected: VideoScenePlan,
	isRetry: boolean,
	canSelect: boolean,
	now: number,
): { result: PlanDecision; save?: VideoScenePlan | Reservation } {
	// A reservation records the original scene images so a retry still detects a removed source.
	let bytes = stored
	let reservation: Partial<Reservation> | null = null
	try {
		// decode a possible reservation
		const value = stored && JSON.parse(stored)
		if (value?.plan && typeof value.attempt === "string" && Number.isFinite(value.until)) {
			// separate the plan from its reservation
			reservation = value
			bytes = JSON.stringify(value.plan)
		}
	} catch {
		// Replace unreadable plans from the authorized scene images.
	}
	const plan = bytes ? resolveSavedVideoScenePlan(bytes, expected, isRetry) : expected
	// check the chapter identity and reservation window
	if (
		reservation?.plan?.episode === expected.episode &&
		reservation.plan.position === expected.position &&
		Number(reservation.until) > now &&
		Number(reservation.until) <= now + PLANNING_WINDOW_MS
	) {
		// wait for the active reservation
		return { result: { status: "wait" } }
	}
	const alreadySaved = bytes === serializeScenePlan(plan)
	// Resolution returns the requested plan itself only when the stored selection needs replacing.
	if (alreadySaved || plan !== expected || (isRetry && bytes)) {
		return { result: { status: "ready", plan }, ...(reservation || !alreadySaved ? { save: plan } : {}) }
	}
	if (!canSelect) {
		return { result: { status: "ready", plan }, save: plan }
	}

	// Commit the reservation before submitting any picture to the model.
	const pending = { plan, until: now + PLANNING_WINDOW_MS, attempt: randomUUID() }
	return { result: { status: "select", reservation: pending }, save: pending }
}

// Both workers compare the reservation bytes before the selected animation can be saved.
function serializeScenePlan(value: VideoScenePlan | Reservation): string {
	return JSON.stringify(
		"plan" in value ? { ...value, plan: toStoredVideoScenePlan(value.plan) } : toStoredVideoScenePlan(value),
	)
}

// Serialize only the private object read and write with competing renders and episode removal.
async function updatePlan<T>(expected: VideoScenePlan, update: PlanUpdate<T>): Promise<T> {
	const key = toTopicVideoScenePlanKey(expected.episode, expected.position)
	return withTopicVideoLock(expected.episode, async () => {
		// read and update the stored plan
		const bytes = (await attachmentExists(key)) ? await getAttachmentBytes(key) : null
		const { result, save } = update(bytes && new TextDecoder().decode(bytes))
		if (save) {
			// upload only a requested replacement
			await uploadAttachment(key, new TextEncoder().encode(serializeScenePlan(save)), "application/json")
		}
		return result
	})
}

/**
 * Verifies each stored plan and its source pictures against the hash on the published chapters part.
 */
export async function canReusePublishedVideoChapters(options: {
	episode: string
	chaptersKey: string
	segments: VideoSegment[]
	// provide chapter images and source information
	chapterImages: Map<number, VideoChapterImages>
	sources: VideoSceneSource[]
	posterHash: string | null
	signal?: AbortSignal
}): Promise<boolean> {
	// look up the expected publication
	const { episode, chaptersKey, segments, chapterImages, sources, posterHash, signal } = options
	const expected = readTopicVideoScenePlansHash(episode, chaptersKey)
	if (!expected) {
		return false
	}

	// check every plan and its approved pictures in the order their scenes were encoded
	const planHashes: string[] = []
	for (const segment of segments) {
		if (segment.kind === "chapter") {
			// check the saved plan for each chapter
			const images = chapterImages.get(segment.position)?.images ?? []
			const planHash = await checkStoredChapterPictures(episode, segment.position, images, signal)
			if (!planHash) {
				return false
			}
			// collect verified plan hashes
			planHashes.push(planHash)
		}
	}

	// a plan written by a competing render cannot authorize pixels in the published film
	return toVideoScenePlansHash(planHashes, sources, posterHash) === expected
}

// verify the original resources, generated illustrations and any poster used as fallback artwork
async function checkStoredChapterPictures(
	episode: string,
	position: number,
	images: VideoSegmentImage[],
	signal?: AbortSignal,
): Promise<string | null> {
	// require a saved chapter plan
	const key = toTopicVideoScenePlanKey(episode, position)
	if (!(await attachmentExists(key))) {
		return null
	}
	// load the plan and collect approved images
	const stored = await getAttachmentBytes(key)
	const approved = new Set<string>()
	for (const image of images) {
		// check cancellation before hashing each image
		signal?.throwIfAborted()
		const bytes = image.loadSceneImage ? await image.loadSceneImage() : await image.loadStillPng()
		approved.add(sha256Hash(bytes))
	}
	// malformed plans, unfinished reservations and withdrawn pictures require freshly encoded frames
	try {
		return checkRetainedScenePictures(JSON.parse(new TextDecoder().decode(stored)), episode, position, approved)
	} catch {
		return null
	}
}

// Prepare only this Finding's images and caption cues for the supervised, offline chapter renderer.

import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import sharp from "sharp"

import { toUprightImageSize } from "../uprightImageSize"
import { applyGeneratedPictureAnimation } from "./generatedPictureAnimation"
import { acceptLocalPictureAnimation, FILM_LOCAL_ANIMATION_LIMIT } from "./pictureAnimation"
import { planPictureAnimation } from "./planPictureAnimation"
import { loadReviewedAnimation } from "./reviewedAnimation"
import { recordTopicVideoSpend } from "./topicVideoRows"
import { type RunOutsideSlot, runWithoutSlot } from "./topicVideoSlot"
import type { VideoCaptionCue } from "./videoCaptions"
import { loadPodcastCardStillPng, toVideoStillPng } from "./videoFrames"
import { joinVideoPartShots, renderSegmentShots, type VideoChapterImages, type VideoSegmentImage } from "./videoParts"
import { checkVideoSceneOutput } from "./videoSceneOutput"
import { planVideoScenes, sha256Hash, toStoredVideoScenePlan } from "./videoScenePlan"
import { saveVideoScenePlan } from "./videoSceneStorage"
import { VIDEO_FRAMES_PER_SECOND, type VideoSegment } from "./videoTimeline"

// one chapter's render: its podcast episode, the render's temp folder, the chapter's images, timeline segment, and
// captions, whether the attempt is a retry, what animations it may use and who pays, and how its plan is saved
type RenderVideoSceneOptions = {
	podcastEpisodeId: string
	workDirectory: string
	chapter: VideoChapterImages
	segment: Extract<VideoSegment, { kind: "chapter" }>
	captions: VideoCaptionCue[]
	isRetry: boolean
	// the pictures already animated in this film, and the animation's billing
	localAnimationAssets?: Set<string>
	animationBilling?: { billedUserId: string; isPlatformBilled: boolean; isStoredAnimationOnly?: boolean }
	resolvePlan?: typeof saveVideoScenePlan
	onEncodedPlan?: (planHash: string) => void
	// runs the planner's call and a paid clip's generation outside the render's slot
	runOutsideSlot?: RunOutsideSlot
	signal?: AbortSignal
}

/**
 * Writes the chapter's silent H.264 part. Its approved pictures and silent animation files belong to this attempt.
 */
export async function renderVideoScene({
	podcastEpisodeId,
	workDirectory,
	chapter,
	segment,
	captions,
	isRetry,
	resolvePlan = saveVideoScenePlan,
	onEncodedPlan,
	localAnimationAssets = new Set<string>(),
	animationBilling,
	runOutsideSlot = runWithoutSlot,
	signal,
}: RenderVideoSceneOptions): Promise<string> {
	const directory = await mkdtemp(join(workDirectory, "scene-"))
	try {
		const prepared = await prepareVideoSceneImages(chapter.images, directory, signal)
		const { videoSceneImages, images } = prepared
		const { position, startSeconds, frameCount } = segment
		const endFrame = Math.round(startSeconds * VIDEO_FRAMES_PER_SECOND) + frameCount
		const chapterCaptions = captions.filter(
			(cue) => cue.startSeconds >= startSeconds && Math.round(cue.startSeconds * VIDEO_FRAMES_PER_SECOND) < endFrame,
		)
		const renderBuild = await videoSceneBuild()
		const input = {
			videoSceneImages,
			renderBuild,
			episode: podcastEpisodeId,
			position,
			startSeconds,
			frameCount,
			title: chapter.hasPublicSceneSource ? chapter.lowerThirdText.title : "",
			sourceImageHashes: videoSceneImages.map((asset) => asset.sourceImageHash),
			captions: chapter.hasPublicSceneSource ? chapterCaptions : [],
		}
		const expected = planVideoScenes(input)
		const plan = await resolvePlan(
			expected,
			isRetry,
			animationBilling &&
				!animationBilling.isStoredAnimationOnly &&
				chapter.hasPublicSceneSource &&
				localAnimationAssets.size < FILM_LOCAL_ANIMATION_LIMIT
				? async () => {
						// Consider only shown pictures that have no approved loop. Keep each exact image once per call.
						const candidates = videoSceneImages.flatMap((asset, index) => {
							const origin = asset.origin
							const image = images[index]
							const { sourceImageHash } = asset

							// leave out a picture that is not shown, already has a loop, or was listed earlier
							const isShown = expected.beats.some((beat) => beat.sourceImageHash === sourceImageHash)
							const firstIndex = videoSceneImages.findIndex((entry) => entry.sourceImageHash === sourceImageHash)
							if (!image || origin === "house" || asset.animationFileHash || !isShown || firstIndex !== index) {
								return []
							}

							// the picture as a candidate, with the loader of its thumbnail
							return [{ ...asset, origin, thumbnail: image.loadStillPng }]
						})

						// ask the planner outside the render's slot, and keep the montage if it fails
						try {
							const recordCost = (dollars: number): Promise<void> =>
								recordTopicVideoSpend({
									podcastEpisodeId,
									billedUserId: animationBilling.isPlatformBilled ? null : animationBilling.billedUserId,
									kind: "topicVideoAnimationPlan",
									dollars,
								})
							return await runOutsideSlot(() =>
								planPictureAnimation(candidates, { ...animationBilling, recordCost }, signal),
							)
						} catch (error) {
							signal?.throwIfAborted()
							console.warn("Film picture animation planning failed", {
								podcastEpisodeId,
								position,
								reason: error instanceof Error ? error.name : "unknown",
							})
							return []
						}
					}
				: undefined,
			signal,
		)
		// A paid animation uses the billed user's monthly allowance. Approved host loops have their own artwork.
		const animatedSourceImageHash =
			chapter.hasPublicSceneSource && animationBilling && !animationBilling.isPlatformBilled
				? await runOutsideSlot(() =>
						applyGeneratedPictureAnimation({
							plan,
							images,
							directory,
							billedUserId: animationBilling.billedUserId,
							isRetry: isRetry || !!animationBilling.isStoredAnimationOnly,
							signal,
						}),
					)
				: undefined

		// Allocate local effects in chapter order. Repeated shots of one picture use the same slot.
		for (const [index, image] of images.entries()) {
			const region = plan.pictureAnimations?.find(
				(choice) => choice.sourceImageHash === videoSceneImages[index]?.sourceImageHash,
			)
			// the paid clip's picture takes no local effect, and a film takes eight local effects at most
			if (
				region &&
				region.sourceImageHash !== animatedSourceImageHash &&
				acceptLocalPictureAnimation(localAnimationAssets, region.sourceImageHash)
			) {
				image.pictureAnimation = region
			}
		}
		// The normal montage encoder places each moving picture under its pan, zoom, lower third and fades.
		const plannedShots = plan.beats.map((beat, index) => ({
			startFrame: beat.start,
			frameCount: beat.end - beat.start,
			move: beat.move,
			imageIndex: index % plan.videoSceneImages.length,
		}))
		const shotPaths = await renderSegmentShots({
			podcastEpisodeId,
			workDirectory: directory,
			segment,
			images,
			plannedShots,
			lowerThirdText: chapter.lowerThirdText,
			captionStartSeconds: captions.map((cue) => cue.startSeconds),
			signal,
		})
		const output = join(workDirectory, `scene-${position}.mp4`)
		await joinVideoPartShots({ shotPaths, listPath: join(directory, "shots.txt"), partPath: output, signal })
		await checkVideoSceneOutput(output, frameCount, signal)
		// bind the completed frames to the exact plan held by this encoder
		onEncodedPlan?.(sha256Hash(JSON.stringify(toStoredVideoScenePlan(plan))))
		return output
	} finally {
		await rm(directory, { recursive: true, force: true })
	}
}

// Bind each animation loop to its reviewed source and store its file hash in the private plan.
async function prepareVideoSceneImages(
	input: VideoSegmentImage[],
	directory: string,
	signal?: AbortSignal,
): Promise<{
	images: VideoSegmentImage[]
	videoSceneImages: NonNullable<import("./videoScenePlan").VideoSceneInput["videoSceneImages"]>
}> {
	// collect scene images and segment metadata
	const videoSceneImages: NonNullable<import("./videoScenePlan").VideoSceneInput["videoSceneImages"]> = []
	const images: VideoSegmentImage[] = []
	for (const image of input) {
		// load each image and identify its source
		signal?.throwIfAborted()
		const original = image.loadSceneImage ? await image.loadSceneImage() : await image.loadStillPng()
		const sourceImageHash = sha256Hash(original)
		const info = toUprightImageSize(await sharp(original, { limitInputPixels: 40_000_000 }).metadata())

		// the reviewed loop of this exact picture, if one exists, written beside the chapter's files
		const clip = await loadReviewedAnimation(original, image.loadStillPng === loadPodcastCardStillPng)
		const animationFileHash = clip ? sha256Hash(clip) : undefined
		const reviewedAnimationPath = animationFileHash ? join(directory, `${animationFileHash}.webm`) : undefined
		if (reviewedAnimationPath && clip) {
			await Bun.write(reviewedAnimationPath, clip)
		}
		videoSceneImages.push({
			sourceImageHash,
			width: info.width,
			height: info.height,
			origin: image.origin ?? "house",
			...(animationFileHash ? { animationFileHash } : {}),
		})
		images.push({
			...image,
			loadStillPng: async (width) => (image.loadSceneImage ? toVideoStillPng(original, width) : original),
			reviewedAnimationPath,
		})
	}
	return { images, videoSceneImages }
}

/**
 * Identifies the renderer whose saved animation plans this worker can replay.
 */
export async function videoSceneBuild(): Promise<string> {
	const paths = [
		"./videoEncode.ts",
		"./videoParts.ts",
		"./videoShots.ts",
		"./videoH264.ts",
		"./reviewedAnimation.ts",
		"./pictureAnimation.ts",
		"./generatedPictureAnimation.ts",
		"./planPictureAnimation.ts",
		"./pictureAnimationChoices.ts",
		"../../models/prompts/plan-picture-animation.md",
		"../package.json",
	].map((path) => fileURLToPath(new URL(path, import.meta.url)))
	const rendererFileHashes = await Promise.all(paths.map(async (path) => sha256Hash(await Bun.file(path).bytes())))
	return toVideoSceneBuildHash(sha256Hash(rendererFileHashes.join("/")))
}

/**
 * Preserves saved selections across source changes that produce identical frames.
 */
export function toVideoSceneBuildHash(fileHash: string): string {
	// the inspection film's chapter markers, the inspection renderers' dependencies, and the Temporal data converter's
	// dependencies leave a Scan's frames the same
	if (
		// Reuse the same frames when only the price of the animation call changes.
		fileHash === "2c4e383345c276ef74a924a61957b693bbbc42e7a88dda316ca2313c05712265" ||
		// reuse saved animation plans after adding group comments to the renderer
		fileHash === "658740eb2e6635285c93208d8ca89c97c0cdd7d8fd5940e756710f2e74637290" ||
		// Resolving Tech Stack imports also leaves the renderer unchanged.
		fileHash === "1eb1a6e5061cffc8f0d151f46e05287e2444c05291d303a83af43e90465451f8" ||
		// Adding the Quality parser to the pipeline manifest leaves the renderer unchanged.
		fileHash === "46d6d27a3ce01bca013f4c83a94887e4c634ff68ee0e44f94914a009beed9145" ||
		fileHash === "d85c69fe1168db3e7e8fe39c0044957341594586d523a7bfe59b20c1e51883a8" ||
		fileHash === "4254eacdebc174b98832bd1b65851c1e2174f51c775346e3cbdaa4ada9414820" ||
		fileHash === "ff19c4160459795bd633e83484d4d4a25a6d5abd22d05170b737914848acbe2e" ||
		fileHash === "fe21faa6823a159bd37a51fdc0f310b8af141d3e2f04feb7ec77163d53acdfd1" ||
		// Passing the animation planner's key to the chat model as an option leaves the renderer unchanged.
		fileHash === "a57da395bebf7fd15badeeaa50d98aea04924f502f5237a2b70446f09b282973" ||
		// adding the XML parser that reads Maven Central to the pipeline manifest leaves the renderer unchanged
		fileHash === "853a4c083935067c0ad34a9a31c7c562e469a575fcc0cbe82bab0160302feea9" ||
		// renaming the field of the user who pays for an animation leaves the renderer unchanged
		fileHash === "cf5ac528614a2edaaf7a54b51e105a18687318844fc60cb254052021de1bee1f"
	) {
		return "bc35731dab1550e02a3b9d560aa35b7d654663a709539c69d03c267ed339812e"
	}

	// an earlier source change that left the frames the same
	return fileHash === "aff8b4e73f4e1b688a572c3e6c131978644c6f442f8178863cb46b7cf36ad7aa"
		? "e14d44279057bdf0fafc7725276fae9d37277a2d0dfad6dee9c5efc04254b4ae"
		: fileHash
}

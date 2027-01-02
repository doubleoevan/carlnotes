// the response that serves one file of a topic's, a podcast episode's, a Topic Post's, or a film's image, gated by the
// topic's visibility, and the check that lets an unchecked image's files go to its uploader alone

import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { attachmentStream, openStoredImage } from "@carlnotes/db/store"
import { loadUncheckedImageForUploader, type UncheckedImageSubject } from "@carlnotes/db/uncheckedImages"
import { toTopicImageCacheTag } from "@carlnotes/server/edgePurge"
import type { Context } from "hono"
import { stream } from "hono/streaming"
import { isAllowed } from "../authorization"
import { type AppEnv, currentUser } from "../currentUser"
import { PRIVATE_NO_STORE_CACHE_CONTROL, toVersionedImageHeaders, UNVERSIONED_CACHE_CONTROL } from "../edgeCache"
import { isValidGatedImageSignature } from "../signedImagePaths"
import type { NamedTopic } from "./permissions"

// the topic whose visibility gates the file, the object key of the file, its content type, which is webp if none is
// given, whether the url changes with the image, which it does if not given, and the read a caller already checked,
// which replaces the topic's gate and decides whether the edge may cache the file
export type ServeImageFileOptions = {
	topic: NamedTopic
	objectKey: string
	contentType?: string
	isUrlVersioned?: boolean
	checkedReadAccess?: "public" | "private"
	fallbackJpegKey?: string
}

// a file of the image a url names by its hash: the file to serve, the hash the url names, the hash of the subject's
// current image, and the subject whose unchecked image the hash may name
export type ServeCurrentOrUncheckedImageFileOptions = {
	imageFile: Pick<ServeImageFileOptions, "topic" | "objectKey" | "contentType" | "fallbackJpegKey">
	hash: string
	currentImageHash: string | null | undefined
	uncheckedImageSubject: UncheckedImageSubject
}

/**
 * Serves one file of the image a url names by its hash. The subject's current image goes to anyone who may see its
 * topic, and an unchecked upload of the signed-in user goes to them alone, with the headers of a file that never
 * reaches the edge. Any other hash is not found, and a visitor reads no unchecked image.
 */
export async function serveCurrentOrUncheckedImageFile(
	context: Context<AppEnv>,
	{ imageFile, hash, currentImageHash, uncheckedImageSubject }: ServeCurrentOrUncheckedImageFileOptions,
): Promise<Response> {
	if (currentImageHash === hash) {
		return serveImageFile(context, imageFile)
	}

	// the subject's unchecked image under this hash, which only its uploader reads
	const userId = currentUser(context)
	const uncheckedImage = userId ? await loadUncheckedImageForUploader(uncheckedImageSubject, userId) : null
	return uncheckedImage?.imageHash === hash
		? serveImageFile(context, { ...imageFile, checkedReadAccess: "private" })
		: context.json({ error: "not found" }, 404)
}

/**
 * Serves one image file under its topic's visibility: a public topic's file immutable at the edge under the topic's
 * tag, a non-public topic's file without caching to a session the view gate grants or a request signed for its
 * path, and 404 otherwise. A file at a url that keeps naming it through its changes is cached briefly instead.
 */
export async function serveImageFile(
	context: Context<AppEnv>,
	{
		topic,
		objectKey,
		contentType = "image/webp",
		isUrlVersioned = true,
		checkedReadAccess,
		fallbackJpegKey,
	}: ServeImageFileOptions,
): Promise<Response> {
	// a non-public topic's file goes to a session the view gate grants or a request signed for its path, such as an MCP
	// view's, and never to the edge
	const isPublic = checkedReadAccess ? checkedReadAccess === "public" : topic.visibility === "public"
	// A signed path or upload check cannot outlive access to an inspection.
	const requiresLiveAccess = isInspectionTopic(topic) && !isPublic
	if (
		requiresLiveAccess
			? !(await isAllowed(currentUser(context), "topic:view", topic))
			: !checkedReadAccess && !isPublic && !(await isGatedImageReadAllowed(context, topic))
	) {
		return context.json({ error: "not found" }, 404)
	}

	// Check visibility before opening the object. Only a public fallback may be cached.
	const image = await openImageWithFallback(objectKey, contentType, fallbackJpegKey)
	if (!image) {
		return context.json({ error: "not found" }, 404)
	}
	if (image.isFallback) {
		contentType = "image/jpeg"
		isUrlVersioned = false
	}

	// The browser must check the current account again for gated and uploader-only pixels.
	const publicCacheHeaders = isUrlVersioned
		? toVersionedImageHeaders(true)
		: { "Cache-Control": UNVERSIONED_CACHE_CONTROL }
	const privateCacheHeaders = { "Cache-Control": PRIVATE_NO_STORE_CACHE_CONTROL }

	// set the headers of the topic's visibility, with the topic's tag on a public file
	const headers = isPublic
		? { ...publicCacheHeaders, "Cache-Tag": toTopicImageCacheTag(topic.id) }
		: privateCacheHeaders
	for (const [headerName, headerValue] of Object.entries(headers)) {
		context.header(headerName, headerValue)
	}

	// the file's bytes stream from object storage in its content type
	context.header("Content-Type", contentType)
	return stream(context, (responseStream) => responseStream.pipe(image.stream))
}

// whether a request may read a non-public topic's file: it is signed for its path, or its session may view the topic
async function isGatedImageReadAllowed(context: Context<AppEnv>, topic: NamedTopic): Promise<boolean> {
	const isSigned = isValidGatedImageSignature({
		path: context.req.path,
		expires: context.req.query("expires"),
		signature: context.req.query("signature"),
	})
	return isSigned || isAllowed(currentUser(context), "topic:view", topic)
}

// A chapter can lack both styles. Poster variants always have their original JPEG.
async function openImageWithFallback(
	key: string,
	contentType: string,
	fallback?: string,
): Promise<{ stream: ReadableStream; isFallback: boolean } | null> {
	// stream directly when no fallback is available
	if (!fallback) {
		return { stream: attachmentStream(key), isFallback: false }
	}
	// try the current object first
	const current = await openStoredImage(key)
	if (current) {
		return { stream: current, isFallback: false }
	}
	// check for a missing JPEG fallback and stream other fallbacks directly
	const stream = contentType === "image/jpeg" ? await openStoredImage(fallback) : attachmentStream(fallback)
	return stream ? { stream, isFallback: true } : null
}

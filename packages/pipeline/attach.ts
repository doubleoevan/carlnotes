import { TOPIC_ATTACHMENT_MAX_BYTES } from "@carlnotes/contracts/attachmentTypes"
import { toHtmlText, toOneLineText } from "@carlnotes/contracts/text"
import { type DbHandle, db } from "@carlnotes/db"
import { isNotExplainerTopicPost } from "@carlnotes/db/contentFilters"
import type { CustomerChat } from "@carlnotes/db/inspectionChat"
import {
	loadPersonalSourcesReviewContexts,
	type PersonalSourcesContextVersion,
	type PersonalSourcesReviewContext,
} from "@carlnotes/db/personalSourcesContext"
import { uploadProtectedFile } from "@carlnotes/db/protectedFiles"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { attachments, topics } from "@carlnotes/db/schema/topics"
import {
	clearPendingObjectDeletion,
	deleteStoredObject,
	MAX_KEY_FILENAME_CHARS,
	recordPendingObjectDeletionBeforeUpload,
	recordPendingObjectDeletions,
	toAttachmentKey,
} from "@carlnotes/db/store"
import { FIRECRAWL_COST_PER_FETCH } from "@carlnotes/models/budget"
import { cheapModel, customerChatModel } from "@carlnotes/models/models"
import { throwPrivateModelError } from "@carlnotes/models/privateModelErrors"
import { PRIVATE_MODEL_OPTIONS } from "@carlnotes/models/privateModelOptions"
// the prompt loader fetches the registry version first, falling back to the bundled markdown
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { type PaidCallResult, runUserPaidCall } from "@carlnotes/models/userPaidCalls"
import { writingModel } from "@carlnotes/models/writingModels"
import { isHostRejection, toFetchableUrl } from "@carlnotes/server/publicFetch"
import { generateText } from "ai"
import { and, desc, eq, isNotNull } from "drizzle-orm"
import { AttachmentBudgetSpentError, AttachmentValidationError, isSupportedAttachmentType } from "./attachContentType"
import { separateRepeatedRecords, toGroundedDocumentNotes } from "./attachRecords"
import { MAX_LINE_SHIFT } from "./chunk"
import { type FetchResult, fetchContent } from "./scrape"
import { startAttachmentWorkflow } from "./temporalClient"

// a persisted attachment row, and the upload ingestAttachment input
type Attachment = typeof attachments.$inferSelect
type AttachmentUpload = {
	topicId: string
	filename: string
	contentType: string
	bytes: Uint8Array
	sourceUrl?: string
}

// limit the extracted text fed to the model
const MAX_EXTRACT_CHARS = 8000
const MAX_REVIEW_CONTEXT_CHARS = 24_000

// the search purpose never loads private personal sources text. review carries only its version alongside the bounded text
export type TopicScanContext = {
	name: string
	context: string
	personalSourcesVersions?: PersonalSourcesContextVersion[]
	personalSources?: PersonalSourcesReviewContext[]
	embeddingContext?: string
}
// a fetched page is stored as markdown
const PAGE_EXTENSION = ".md"
const MAX_PAGE_NAME_CHARS = MAX_KEY_FILENAME_CHARS - PAGE_EXTENSION.length

// how long the page fetch may wait out a rate limit, because the user is waiting on the request
const PAGE_FETCH_WAIT_MS = 20_000

// the synchronous half of ingestion
export async function ingestAttachment(attachmentUpload: AttachmentUpload): Promise<Attachment> {
	const { topicId, filename, contentType, bytes, sourceUrl = null } = attachmentUpload
	// validate the size and type of the payload before touching storage
	if (bytes.byteLength > TOPIC_ATTACHMENT_MAX_BYTES) {
		throw new AttachmentValidationError(`attachment exceeds ${TOPIC_ATTACHMENT_MAX_BYTES} bytes`)
	}
	// an empty upload would store fine and read back as a ready attachment that downloads to nothing, so prevent it here
	if (bytes.byteLength === 0) {
		throw new AttachmentValidationError("attachment is empty")
	}
	if (!isSupportedAttachmentType(contentType)) {
		throw new AttachmentValidationError(`unsupported attachment content type: ${contentType}`)
	}

	// reject a nonexistent topic before spending storage. the foreign key would only catch it at insert
	await isExistingTopic(topicId)

	// record the key as pending with the upload grace period, then store the encrypted bytes under a key that is namespaced
	// by topic and attachment
	const attachmentId = crypto.randomUUID()
	const objectKey = toAttachmentKey(topicId, attachmentId, filename)
	await recordPendingObjectDeletionBeforeUpload(objectKey)
	await uploadProtectedFile({ objectKey, bytes, contentType })

	// from here the object exists
	try {
		const attachmentRow = {
			id: attachmentId,
			topicId,
			objectKey,
			filename,
			contentType,
			byteSize: bytes.byteLength,
			context: "",
			sourceUrl,
		}

		// insert the row and clear the key's pending deletion in one transaction
		const attachment = await db.transaction(async (transaction) => {
			const [insertedAttachment] = await transaction.insert(attachments).values(attachmentRow).returning()
			await clearPendingObjectDeletion(objectKey, transaction)
			return insertedAttachment
		})
		if (!attachment) {
			throw new Error(`failed to persist attachment for topic ${topicId}`)
		}

		// start the durable workflow that extracts, summarizes, and marks the attachment ready
		await startAttachmentWorkflow(attachmentId)
		return attachment
	} catch (error) {
		// delete the attachment row, record the key again, and delete the object, then rethrow the original failure
		await db
			.delete(attachments)
			.where(eq(attachments.id, attachmentId))
			.catch(() => {})

		// record the key again and delete the object
		await recordPendingObjectDeletions({ handle: db, objectKeys: [objectKey] }).catch(() => {})
		await deleteStoredObject(objectKey)
		throw error
	}
}

// the Topic that the page is attached to, the page's url, and the user who adds it, whom the fetch bills
type UrlAttachmentAdd = { topicId: string; url: string; userId: string }

/**
 * Ingest a URL as an attachment. The page is fetched here, then handed to the same synchronous half a file upload uses,
 * so storage, persistence, and orphan cleanup are the shared path. A url that cannot be fetched is rejected instead of
 * stored. The fetch is the adding user's spend: a spent monthly budget throws an error before any page is fetched.
 */
export async function ingestUrlAttachment({ topicId, url, userId }: UrlAttachmentAdd): Promise<Attachment> {
	// reject a malformed, non-http, or internal url before any request goes out. each rejection names its own reason
	let fetchableUrl: URL
	try {
		fetchableUrl = toFetchableUrl(url)
	} catch (error) {
		throw new AttachmentValidationError(error instanceof Error ? error.message : String(error))
	}

	// an attached url names a page to read, so it takes the scrape instead of the caption path a video would.
	// a page its host refuses is the user's to fix, and any other fetch failure is an infrastructure fault that is rethrown
	const fetchPage = async (): Promise<PaidCallResult<FetchResult>> => {
		const pageFetchResult = await fetchContent(fetchableUrl.toString(), "read", {
			waitDeadlineAt: Date.now() + PAGE_FETCH_WAIT_MS,
		}).catch((error: unknown) => {
			if (isHostRejection(error)) {
				throw new AttachmentValidationError(`this page could not be read: ${url}`)
			}
			throw error
		})

		// the page, and what its fetch cost
		return { callResult: pageFetchResult, dollars: pageFetchResult.cost }
	}

	// the fetch is the adding user's spend, and a spent budget fetches nothing
	const urlAttachmentFetch = {
		userId,
		kind: "urlAttachmentFetch",
		topicId,
		maxDollars: FIRECRAWL_COST_PER_FETCH,
	} as const
	const paidFetch = await runUserPaidCall(urlAttachmentFetch, fetchPage)
	if (paidFetch.status === "budgetSpent") {
		throw new AttachmentBudgetSpentError()
	}
	const fetchResult = paidFetch.callResult

	// the processing workflow reads this Markdown as a document
	return ingestAttachment({
		topicId,
		filename: toPageFilename(fetchableUrl),
		contentType: "text/markdown",
		bytes: new TextEncoder().encode(fetchResult.text),
		sourceUrl: fetchableUrl.toString(),
	})
}

/**
 * A filename for a fetched page, built from its host and path so the stored object reads as its origin.
 */
function toPageFilename(pageUrl: URL): string {
	// a fetched page has no filename the way an upload does, so use the url
	const filePath = pageUrl.pathname.replaceAll("/", "-").replace(/^-+|-+$/g, "")
	const pageName = `${pageUrl.hostname}${filePath ? `-${filePath}` : ""}`
	return `${pageName.slice(0, MAX_PAGE_NAME_CHARS)}${PAGE_EXTENSION}`
}

// throw an error if the topic doesn't exist
async function isExistingTopic(topicId: string): Promise<void> {
	// the foreign key would only catch a bad topic at insert, after the work is done. check up front instead
	const [topic] = await db.select({ id: topics.id }).from(topics).where(eq(topics.id, topicId))
	if (!topic) {
		throw new Error(`topic ${topicId} not found`)
	}
}

// build the context-generation prompt over attach-context.md, limited so a huge document can't blow the token budget
export async function buildContextPrompt(text: string): Promise<BuiltPrompt> {
	// fetch the registry version first, then limit the document length to bound the token spend
	const { template, name, registryPrompt } = await fetchPromptTemplate("attach-context")

	// mark the boundary of a clipped document
	const prompt = writePrompt(template, { document: toCutExtract(text, "document") })
	return { prompt, name, registryPrompt }
}

// a text cut at the longest extract a model reads, with the cut marked by what the text is and how long it runs
function toCutExtract(text: string, noun: string): string {
	if (text.length <= MAX_EXTRACT_CHARS) {
		return text
	}
	// skip a partial row only at a nearby break and report the actual retained length
	const lineEnd = text.lastIndexOf("\n", MAX_EXTRACT_CHARS - 1) + 1
	const end = noun === "document" && lineEnd >= MAX_EXTRACT_CHARS - MAX_LINE_SHIFT ? lineEnd : MAX_EXTRACT_CHARS
	return `${text.slice(0, end)}\n\n[The ${noun} is cut here. It runs ${text.length.toLocaleString("en-US")} characters and only the first ${end.toLocaleString("en-US")} are included.]`
}

// Summarize document text on the supplied billing route.
export async function generateAttachmentContext(text: string, chatRoute?: string | CustomerChat): Promise<string> {
	// Separate repeated records only inside the exact input limit.
	const { text: prose, records } = separateRepeatedRecords(toCutExtract(text, "document"))
	// A chunk made entirely of repeated entries needs no model call.
	if (!prose || (records && /^\[The document is cut here\.[^\n]+\]$/.test(prose))) {
		return records
	}
	// Keep short complete headers and individual exceptions verbatim.
	if (records && prose.length <= 512 && /[.!?]$/.test(prose)) {
		return `${prose}\n${records}`
	}
	const contextPrompt = await buildContextPrompt(records ? prose : text)

	// keep the extract and its summary out of model traces
	const { text: context } = await generateText({
		model: typeof chatRoute === "object" ? customerChatModel(chatRoute, "attachment") : cheapModel(chatRoute),
		...(typeof chatRoute === "object" ? { maxRetries: 0, maxOutputTokens: 3000 } : {}),
		prompt: contextPrompt.prompt,
		...PRIVATE_MODEL_OPTIONS,
	}).catch(throwPrivateModelError)
	return [toGroundedDocumentNotes(context.trim(), prose), records].filter(Boolean).join("\n")
}

// Describe an attached image on the reader’s billing route.
export async function generateImageContext(
	dataUrl: string,
	chatRoute?: string | CustomerChat,
	abortSignal?: AbortSignal,
): Promise<string> {
	// fetch and write the prompt. it takes no variables, and the image includes everything the model reads
	const { template } = await fetchPromptTemplate("attach-image-context")
	const prompt = writePrompt(template, {})
	abortSignal?.throwIfAborted()

	// send the prompt and the image as one user message
	const { text } = await generateText({
		abortSignal,
		model:
			typeof chatRoute === "object"
				? customerChatModel(chatRoute, "attachment")
				: writingModel("imageNotes", chatRoute),
		...(typeof chatRoute === "object" ? { maxRetries: 0, maxOutputTokens: 3000 } : {}),
		messages: [
			{
				role: "user",
				content: [
					{ type: "text", text: prompt },
					{ type: "image", image: dataUrl },
				],
			},
		],
		...PRIVATE_MODEL_OPTIONS,
	}).catch(throwPrivateModelError)
	return text.trim()
}

// the context a scan reads for a topic. the topic's prompt merged with every attachment's context, and for a review
// with the topic's published Topic Posts
export async function buildTopicScanContext({
	topicId,
	purpose,
}: {
	topicId: string
	purpose: "review" | "search"
}): Promise<TopicScanContext> {
	// read the topic's name and prompt. throw an error if the topic does not exist
	const [topic] = await db
		.select({ name: topics.name, prompt: topics.prompt })
		.from(topics)
		.where(eq(topics.id, topicId))
	if (!topic) {
		throw new Error(`topic ${topicId} not found`)
	}

	// Search still uses the entire attachment context.
	const prompt = topic.prompt.trim()
	if (purpose === "search") {
		const rows = await selectReadyAttachments(db, topicId)
		return { name: topic.name, context: appendAttachmentContexts(prompt, rows) }
	}

	// stop once the prompt, attachments and newest published Topic Posts fill the review
	const budget = Math.max(0, MAX_REVIEW_CONTEXT_CHARS - topic.name.length - 2)
	const publicContext = await loadReviewContext(topicId, prompt, budget)

	// retain public context separately from sender-private review inputs
	const personalSources = await loadPersonalSourcesReviewContexts(topicId)
	if (personalSources.length === 0) {
		return { name: topic.name, context: publicContext }
	}
	const privateShare = Math.floor(4000 / personalSources.length)
	const privateText = personalSources.map((context) => context.text.slice(0, privateShare)).join("\n")
	return {
		name: topic.name,
		context: publicContext,
		personalSources,
		personalSourcesVersions: personalSources.map(({ topicId, userId, revision }) => ({ topicId, userId, revision })),
		embeddingContext: `${[topic.name, publicContext].join("\n\n").slice(0, 3998)}\n\n${privateText}`,
	}
}

// Use identical visibility and tie breaking for search and review.
function selectReadyAttachments(handle: DbHandle, topicId: string) {
	return handle
		.select({ filename: attachments.filename, context: attachments.context })
		.from(attachments)
		.where(and(eq(attachments.topicId, topicId), eq(attachments.status, "ready")))
		.orderBy(attachments.filename, attachments.id)
}

// Count each label and separator while omitting empty contexts.
function appendAttachmentContexts(context: string, rows: { filename: string; context: string | null }[]): string {
	const labeled = rows.flatMap((row) => {
		const text = row.context?.trim()
		return text ? [`[attachment: ${row.filename}]\n${text}`] : []
	})
	return [context, ...labeled].filter(Boolean).join("\n\n")
}

const REVIEW_ATTACHMENT_PAGE_SIZE = 8

// Load only the attachment pages that can contribute to the review.
async function loadReviewAttachments(
	handle: DbHandle,
	topicId: string,
	prompt: string,
	budget: number,
): Promise<string> {
	let review = prompt.slice(0, budget)
	for (let offset = 0; review.length < budget; offset += REVIEW_ATTACHMENT_PAGE_SIZE) {
		// Use stable offsets within the review transaction.
		const rows = await selectReadyAttachments(handle, topicId).limit(REVIEW_ATTACHMENT_PAGE_SIZE).offset(offset)
		review = appendAttachmentContexts(review, rows).slice(0, budget)
		if (rows.length < REVIEW_ATTACHMENT_PAGE_SIZE) {
			break
		}
	}
	return review
}

// keep the same labels and separators across pages, including the last partial extract
async function loadReviewContext(topicId: string, context: string, budget: number): Promise<string> {
	return db.transaction(
		async (transaction) => {
			let pageSize = 8
			let review = await loadReviewAttachments(transaction, topicId, context, budget)
			for (let offset = 0; review.length < budget; ) {
				// read one batch in stable publication order, without the link Topic Post that the app published by itself
				const rows = await transaction
					.select({
						title: topicPosts.title,
						html: topicPosts.html,
						kind: topicPosts.kind,
						summary: topicPosts.summary,
					})
					.from(topicPosts)
					.innerJoin(topics, eq(topics.id, topicPosts.topicId))
					.where(and(eq(topicPosts.topicId, topicId), isNotNull(topicPosts.publishedAt), isNotExplainerTopicPost))
					.orderBy(desc(topicPosts.publishedAt), topicPosts.id)
					.limit(pageSize)
					.offset(offset)
				for (const row of rows) {
					// convert only the bodies that contribute to this review
					const extract = toCutExtract(toReviewTopicPostText(row), "post")
					review = [review, `[topic post: ${toOneLineText(row.title)}]\n${extract}`].filter(Boolean).join("\n\n")
					if (review.length >= budget) {
						return review.slice(0, budget)
					}
				}

				// a short page is the last one
				if (rows.length < pageSize) {
					break
				}

				// limit each batch of short topic posts until the review text is full
				offset += rows.length
				pageSize = 64
			}
			return review
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	)
}

// a published Topic Post's text as a review reads it. a link Topic Post reads as its summary and its note
function toReviewTopicPostText(topicPostRow: { html: string; kind: string; summary: string | null }): string {
	const bodyText = toHtmlText(topicPostRow.html)
	return topicPostRow.kind === "link" ? [topicPostRow.summary, bodyText].filter(Boolean).join(" ") : bodyText
}

/**
 * Hashes the context text that a Scan reviews against, which the Finding records as its hash.
 */
export function toTopicContextHash(contextText: string): string {
	return new Bun.CryptoHasher("sha256").update(contextText.trim()).digest("hex")
}

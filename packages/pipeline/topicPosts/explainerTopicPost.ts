// the explainer Topic Post on every Skill and the Releases Topic, published in the name of the Topic's owner
// it is a link Topic Post and shares the explainer article, which is the Topic Post about Inspections
import { toCanonicalUrl } from "@carlnotes/contracts/canonicalUrl"
import { EXPLAINER_ARTICLE } from "@carlnotes/contracts/inspectionsExplainer"
import { toTopicPostPath } from "@carlnotes/contracts/seo"
import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import { db } from "@carlnotes/db"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { addViewer } from "@carlnotes/db/viewerCounts"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { appUrl } from "@carlnotes/server/appUrl"
import { toUserViewerElement } from "@carlnotes/server/viewerElements"
import { and, eq, isNotNull, sql } from "drizzle-orm"
import { storeMissingLinkPreview } from "../storedLinkPreviews"
import { setLinkTopicPostImage } from "./linkTopicPostImage"
import { screenLinkTopicPostPage } from "./linkTopicPostScreen"

// match the path of a Topic Post's page, and capture the Topic Post's id
const TOPIC_POST_PATH_PATTERN = /^\/topics\/(?:[^/]+\/){1,2}posts\/([^/]+)/

// the explainer article: its title, and the url of its page
type ExplainerArticle = { title: string; linkUrl: string }

// the columns of the explainer Topic Post that say what is missing or out of date
const explainerTopicPostColumns = {
	id: topicPosts.id,
	version: topicPosts.version,
	linkUrl: topicPosts.linkUrl,
	summary: topicPosts.summary,
	imageHash: topicPosts.imageHash,
	imageOrigin: topicPosts.imageOrigin,
}
type ExplainerTopicPostRow = Pick<typeof topicPosts.$inferSelect, keyof typeof explainerTopicPostColumns>

// a Topic whose link Topic Post is missing or out of date, and the article to share
// topicPost is the stored link Topic Post, or null before the app publishes it
type DueExplainerTopicPost = {
	topic: { id: string; ownerId: string }
	explainerArticle: ExplainerArticle
	topicPost: ExplainerTopicPostRow | null
}

/**
 * Returns whether the explainer Topic Post on a Topic is missing or out of date. Returns false for a Topic that gets
 * none, and for a deleted explainer Topic Post, which is not published again.
 */
export async function isExplainerTopicPostDue(topicId: string): Promise<boolean> {
	return (await loadDueExplainerTopicPost(topicId)) !== null
}

/**
 * Publishes the explainer Topic Post on a Topic, or moves it to the article's new address, after the page screen has
 * read the article. Gives it the image of the article's page. Returns its id if its summary has to be written.
 */
export async function saveExplainerTopicPost(topicId: string): Promise<string | null> {
	const dueExplainerTopicPost = await loadDueExplainerTopicPost(topicId)
	if (!dueExplainerTopicPost) {
		return null
	}

	// a link Topic Post with the article's address lacks only its image or its summary
	const { topic, explainerArticle } = dueExplainerTopicPost
	const topicPost =
		dueExplainerTopicPost.topicPost?.linkUrl === explainerArticle.linkUrl
			? dueExplainerTopicPost.topicPost
			: await saveScreenedExplainerTopicPost(dueExplainerTopicPost)
	if (!topicPost) {
		return null
	}

	// take the image of the article's page if the link Topic Post has no current image
	if (!topicPost.imageOrigin) {
		await storeMissingLinkPreview(explainerArticle.linkUrl)
		await setLinkTopicPostImage({ ...topicPost, kind: "link", linkUrl: explainerArticle.linkUrl })
	}
	await clearVisitorPagesOfTopic(topic.id)
	return topicPost.summary === null ? topicPost.id : null
}

// load a Topic whose link Topic Post is missing or out of date, or null for any other Topic
async function loadDueExplainerTopicPost(topicId: string): Promise<DueExplainerTopicPost | null> {
	const explainerArticle = await loadExplainerArticle()
	if (!explainerArticle) {
		return null
	}

	// the Topic with the link Topic Post that the app published on it
	const [topicRow] = await db
		.select({
			id: topics.id,
			ownerId: topics.ownerId,
			topicKind: topics.topicKind,
			explainerTopicPostId: topics.explainerTopicPostId,
			topicPost: explainerTopicPostColumns,
		})
		.from(topics)
		.leftJoin(topicPosts, eq(topicPosts.id, topics.explainerTopicPostId))
		.where(eq(topics.id, topicId))

	// only a Skill and the Releases Topic get a link Topic Post
	// a deleted link Topic Post leaves its id on the Topic
	if (!topicRow || !toTopicKindDefinition(topicRow).hasExplainerTopicPost) {
		return null
	}
	const { id, ownerId, explainerTopicPostId, topicPost } = topicRow
	if (explainerTopicPostId && !topicPost) {
		return null
	}

	// the link Topic Post is complete with the article's address, a summary and an image
	const isTopicPostComplete =
		topicPost?.linkUrl === explainerArticle.linkUrl && topicPost.summary !== null && topicPost.imageOrigin !== null
	return isTopicPostComplete ? null : { topic: { id, ownerId }, explainerArticle, topicPost }
}

// load the explainer article, or null if it has no address or its Topic Post isn't published on a public Topic
async function loadExplainerArticle(): Promise<ExplainerArticle | null> {
	const articleTopicPostId = TOPIC_POST_PATH_PATTERN.exec(EXPLAINER_ARTICLE.path ?? "")?.[1]
	if (!articleTopicPostId) {
		return null
	}

	// the published Topic Post with its Topic, whose name is in the address
	const [articleRow] = await db
		.select({ topicPost: { id: topicPosts.id, title: topicPosts.title }, topic: { id: topics.id, name: topics.name } })
		.from(topicPosts)
		.innerJoin(topics, eq(topics.id, topicPosts.topicId))
		.where(
			and(eq(topicPosts.id, articleTopicPostId), isNotNull(topicPosts.publishedAt), eq(topics.visibility, "public")),
		)
	if (!articleRow) {
		return null
	}

	// return the article's title and the current address of its page
	return {
		title: articleRow.topicPost.title,
		linkUrl: toCanonicalUrl(`${appUrl()}${toTopicPostPath(articleRow.topic, articleRow.topicPost)}`),
	}
}

// publish or update the link Topic Post after the page screen has read the article and judged it safe. any other
// result leaves the Topic as it is until its next Scan
async function saveScreenedExplainerTopicPost(
	dueExplainerTopicPost: DueExplainerTopicPost,
): Promise<ExplainerTopicPostRow | null> {
	const { topic, explainerArticle, topicPost } = dueExplainerTopicPost
	const pageScreen = await screenLinkTopicPostPage({
		userId: topic.ownerId,
		topicId: topic.id,
		linkUrl: explainerArticle.linkUrl,
	})
	if (pageScreen !== "read") {
		console.warn(`the explainer topic post waits for the next scan of ${topic.id}: ${pageScreen}`)
		return null
	}

	// update the link Topic Post that the Topic has, or publish its first
	return topicPost
		? updateExplainerTopicPost(topicPost, explainerArticle)
		: publishExplainerTopicPost(topic, explainerArticle)
}

// publish the link Topic Post and store its id on the Topic in one transaction
async function publishExplainerTopicPost(
	topic: DueExplainerTopicPost["topic"],
	explainerArticle: ExplainerArticle,
): Promise<ExplainerTopicPostRow | null> {
	const publishedTopicPost = await db.transaction(async (transaction) => {
		// lock the Topic, so a second Scan finds the id and publishes nothing
		const [lockedTopic] = await transaction
			.select({ explainerTopicPostId: topics.explainerTopicPostId })
			.from(topics)
			.where(eq(topics.id, topic.id))
			.for("no key update")
		if (!lockedTopic || lockedTopic.explainerTopicPostId) {
			return null
		}

		// insert the link Topic Post as published
		const [insertedTopicPost] = await transaction
			.insert(topicPosts)
			.values({
				topicId: topic.id,
				authorUserId: topic.ownerId,
				kind: "link",
				title: explainerArticle.title,
				linkUrl: explainerArticle.linkUrl,
				publishedAt: new Date(),
			})
			.returning(explainerTopicPostColumns)
		if (!insertedTopicPost) {
			throw new Error("the explainer topic post was not inserted")
		}

		// store the link Topic Post's id without a new edit date for the Topic
		await transaction
			.update(topics)
			.set({ explainerTopicPostId: insertedTopicPost.id, updatedAt: sql`${topics.updatedAt}` })
			.where(eq(topics.id, topic.id))
		return insertedTopicPost
	})

	// count the author as the first viewer, as the publish of any Topic Post does
	if (publishedTopicPost) {
		void addViewer({ kind: "topicPost", id: publishedTopicPost.id }, toUserViewerElement(topic.ownerId))
	}
	return publishedTopicPost
}

// give the link Topic Post the article's new address and title, and clear the summary and the image of the old page
// a link Topic Post that its author saved after the read stays as it is
async function updateExplainerTopicPost(
	topicPost: ExplainerTopicPostRow,
	explainerArticle: ExplainerArticle,
): Promise<ExplainerTopicPostRow | null> {
	const [updatedTopicPost] = await db
		.update(topicPosts)
		.set({
			title: explainerArticle.title,
			linkUrl: explainerArticle.linkUrl,
			linkWordCount: null,
			summary: null,
			imageOrigin: sql`nullif(${topicPosts.imageOrigin}, 'linkPreview')`,
			editedAt: new Date(),
			version: sql`${topicPosts.version} + 1`,
		})
		.where(and(eq(topicPosts.id, topicPost.id), eq(topicPosts.version, topicPost.version)))
		.returning(explainerTopicPostColumns)
	return updatedTopicPost ?? null
}

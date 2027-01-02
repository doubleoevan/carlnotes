// the Topics, the article and the Scan steps that the tests of the explainer Topic Post share
import { MINIMUM_SHOWN_FINDINGS } from "@carlnotes/contracts/enums"
import { EXPLAINER_ARTICLE } from "@carlnotes/contracts/inspectionsExplainer"
import { toTopicPostPath } from "@carlnotes/contracts/seo"
import { db } from "@carlnotes/db"
import { packageSkills } from "@carlnotes/db/schema/packageSkills"
import { findings, resources, scans } from "@carlnotes/db/schema/scans"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { isExplainerTopicPostDue, saveExplainerTopicPost } from "@carlnotes/pipeline/topicPosts/explainerTopicPost"
import { writeStoredTopicPostSummary } from "@carlnotes/pipeline/topicPosts/topicPostSummaries"
import { eq } from "drizzle-orm"
import { toJsonRequest, toSignedInApp } from "../testSession"
import { testId } from "../topic/skillTestFixtures"
import { topicsRoute } from "../topic/topicsRoute"

export const APP_URL = "https://carlnotes.test"
export const EXPLAINER_ARTICLE_TITLE = "How CarlNotes inspections work"

/**
 * Runs what one Scan does for the explainer Topic Post: the check whether it is due, the save and the summary.
 */
export async function runExplainerTopicPostSteps(topicId: string): Promise<void> {
	if (!(await isExplainerTopicPostDue(topicId))) {
		return
	}

	// save the Topic Post, and write its summary if the save returns an id
	const topicPostId = await saveExplainerTopicPost(topicId)
	if (topicPostId) {
		await writeStoredTopicPostSummary(topicPostId)
	}
}

/**
 * Publishes the explainer article on an ordinary public Topic, sets its path in EXPLAINER_ARTICLE, and returns its url.
 */
export async function publishExplainerArticle(
	authorUserId: string,
	articleTitle = EXPLAINER_ARTICLE_TITLE,
): Promise<string> {
	// the ordinary public Topic with the article
	const [articleTopic] = await db
		.insert(topics)
		.values({ ownerId: authorUserId, name: "Documentation", visibility: "public" })
		.returning()

	// the article itself, already published
	const [articleTopicPost] = await db
		.insert(topicPosts)
		.values({ topicId: articleTopic?.id ?? "", authorUserId, title: articleTitle, publishedAt: new Date() })
		.returning()
	if (!articleTopic || !articleTopicPost) {
		throw new Error("the article was not inserted")
	}

	// store the path of the article's page as the path of the explainer article
	EXPLAINER_ARTICLE.path = toTopicPostPath(articleTopic, articleTopicPost)
	return `${APP_URL}${EXPLAINER_ARTICLE.path}`
}

/**
 * Adds a Skill as the previous release saves it, without a topic kind, and returns its id. A database trigger fills in
 * the kind.
 */
export async function insertSkillWithoutTopicKind(ownerId: string): Promise<string> {
	const packageName = `${testId}-${crypto.randomUUID().slice(0, 8)}`
	const [skillTopic] = await db
		.insert(topics)
		.values({ ownerId, name: packageName, visibility: "public", packageSkill: { registry: "npm", name: packageName } })
		.returning()

	// the package's own row names its Topic
	await db
		.insert(packageSkills)
		.values({ name: packageName, slug: packageName, topicId: skillTopic?.id })
		.onConflictDoUpdate({ target: packageSkills.name, set: { topicId: skillTopic?.id } })
	return skillTopic?.id ?? ""
}

/**
 * Adds enough Findings for lists to show the Topic.
 */
export async function insertShownFindings({ ownerId, topicId }: { ownerId: string; topicId: string }): Promise<void> {
	const [scan] = await db.insert(scans).values({ topicId, ownerId }).returning()
	for (let findingCount = 0; findingCount < MINIMUM_SHOWN_FINDINGS; findingCount++) {
		const resourceId = `${testId}-${crypto.randomUUID()}`
		await db.insert(resources).values({ id: resourceId, url: `https://example.com/${resourceId}`, kind: "read" })
		await db.insert(findings).values({ topicId, resourceId, scanId: scan?.id ?? "", relevanceScore: 0.7 })
	}
}

/**
 * Saves a new Skill as the Skill form does, and returns its id.
 */
export async function createSkillWithForm({
	userId,
	packageName: name,
}: {
	userId: string
	packageName: string
}): Promise<string> {
	const createTopicResponse = await toSignedInApp(topicsRoute, userId).request(
		"/topics",
		toJsonRequest({
			name: "Store: Releases & Upgrades",
			prompt: "New releases and upgrades.",
			tags: ["vue"],
			frequency: "weekly",
			scheduledTime: "09:00",
			scheduledDayOfWeek: "monday",
			scheduledTimeZone: "UTC",
			visibility: "public",
			maxTopicFindings: 20,
			inviteEmails: [],
			sources: [{ sourceKind: "search", config: {} }],
			packageSkill: { registry: "npm", name },
		}),
	)
	return (await createTopicResponse.json()).id
}

/**
 * Creates the Releases Topic as the New Topic menu does, and returns its id.
 */
export async function requestReleasesTopicId(userId: string): Promise<string> {
	const createReleasesTopicResponse = await toSignedInApp(topicsRoute, userId).request(
		"/topics/releases",
		toJsonRequest({ scheduledTimeZone: "UTC" }),
	)
	return (await createReleasesTopicResponse.json()).id
}

/**
 * Returns a Topic's Topic Posts, the oldest first.
 */
export function loadTopicPosts(topicId: string): Promise<(typeof topicPosts.$inferSelect)[]> {
	return db.select().from(topicPosts).where(eq(topicPosts.topicId, topicId)).orderBy(topicPosts.publishedAt)
}

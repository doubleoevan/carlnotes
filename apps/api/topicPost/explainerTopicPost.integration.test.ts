// the explainer Topic Post on a real database: which Topics get one, what a new article address, a deletion and a
// failed step change, and which lists leave the Topic Post out
import { afterAll, afterEach, beforeEach, expect, mock, spyOn } from "bun:test"
import { EXPLAINER_ARTICLE } from "@carlnotes/contracts/inspectionsExplainer"
import { db } from "@carlnotes/db"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { topicPostDiscussions, topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import * as emails from "@carlnotes/emails/email"
import * as litellm from "@carlnotes/models/litellm"
import { buildTopicScanContext } from "@carlnotes/pipeline/attach"
import { isIsolatedInspectionDatabase } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { isolatedDatabaseTest } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import * as storedLinkPreviews from "@carlnotes/pipeline/storedLinkPreviews"
import * as temporalClient from "@carlnotes/pipeline/temporalClient"
import { isExplainerTopicPostDue, saveExplainerTopicPost } from "@carlnotes/pipeline/topicPosts/explainerTopicPost"
import * as linkTopicPostArticleText from "@carlnotes/pipeline/topicPosts/linkTopicPostArticleText"
import * as linkTopicPostImage from "@carlnotes/pipeline/topicPosts/linkTopicPostImage"
import * as linkTopicPostScreen from "@carlnotes/pipeline/topicPosts/linkTopicPostScreen"
import * as summarizeTopicPost from "@carlnotes/pipeline/topicPosts/summarizeTopicPost"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { eq } from "drizzle-orm"
import { loadHomeCardIds } from "../home/homeCardIds"
import { loadNewsEventRows } from "../news/newsEventRows"
import { loadProfileRankChoicesPage, loadProfileTopicPostCards } from "../profileCards"
import { profileOrderRoute } from "../profileOrder"
import { searchTopicPosts } from "../search/topicPostSearch"
import { toSitemapXml } from "../sitemap"
import { loadTeamTopicPostCards } from "../team/teamPage"
import { toJsonRequest, toSignedInApp } from "../testSession"
import {
	deleteTestResourcesAndPackages,
	deleteTestUsersAndTeams,
	insertAdminWithTeams,
	insertFinding,
	requestSkillId,
	SKILL_PACKAGES,
	stubMakeSkillSideEffects,
	testId,
} from "../topic/skillTestFixtures"
import {
	APP_URL,
	createSkillWithForm,
	EXPLAINER_ARTICLE_TITLE,
	insertShownFindings,
	insertSkillWithoutTopicKind,
	loadTopicPosts,
	publishExplainerArticle,
	requestReleasesTopicId,
	runExplainerTopicPostSteps,
} from "./explainerTopicPostTestFixtures"
import { loadTopicPageTopicPosts } from "./topicPostCards"
import { topicPostHomeOrderRoute } from "./topicPostHomeOrder"

// the spies of the steps that read the article's page, store its image and write the summary
const restoreEnvSettings = saveEnvSettings(["BETTER_AUTH_URL"])
let screenSpy: ReturnType<typeof spyOn<typeof linkTopicPostScreen, "screenLinkTopicPostPage">>
let setImageSpy: ReturnType<typeof spyOn<typeof linkTopicPostImage, "setLinkTopicPostImage">>
let summarizeSpy: ReturnType<typeof spyOn<typeof summarizeTopicPost, "summarizeTopicPost">>
beforeEach(() => {
	// set the app's address, and stub the work around a new Skill
	Bun.env.BETTER_AUTH_URL = APP_URL
	stubMakeSkillSideEffects()

	// a page that is read and judged safe, and an image that is stored on the Topic Post
	screenSpy = spyOn(linkTopicPostScreen, "screenLinkTopicPostPage").mockResolvedValue("read")
	spyOn(storedLinkPreviews, "storeMissingLinkPreview").mockResolvedValue(null)
	setImageSpy = spyOn(linkTopicPostImage, "setLinkTopicPostImage").mockImplementation(async ({ id, linkUrl }) => {
		const imageHash = Bun.hash(linkUrl ?? "").toString(16)
		await db.update(topicPosts).set({ imageHash, imageOrigin: "linkPreview" }).where(eq(topicPosts.id, id))
		return "set"
	})

	// the summary names the Topic and the address that it was written for
	spyOn(litellm, "loadOrProvisionUserLiteLLMKey").mockResolvedValue("owner-key")
	spyOn(linkTopicPostArticleText, "loadLinkTopicPostArticleText").mockResolvedValue({
		kind: "page",
		text: "An article",
	})
	summarizeSpy = spyOn(summarizeTopicPost, "summarizeTopicPost").mockImplementation(async (summaryInput) => ({
		summary: summaryInput.kind === "link" ? `${summaryInput.topicName} ${summaryInput.linkUrl}` : null,
		costDollars: 0,
	}))
})

// put the address and the stubs back, and delete the test's rows
afterEach(async () => {
	EXPLAINER_ARTICLE.path = null
	restoreEnvSettings()
	mock.restore()
	if (isIsolatedInspectionDatabase) {
		await deleteTestUsersAndTeams()
	}
})

// a package keeps its row after its Skill is gone
afterAll(async () => {
	if (isIsolatedInspectionDatabase) {
		await deleteTestResourcesAndPackages()
	}
})

isolatedDatabaseTest("every Skill and the Releases Topic get the explainer Topic Post once", async () => {
	const { adminId } = await insertAdminWithTeams(["typescript", "vue"])
	const linkUrl = await publishExplainerArticle(adminId)
	const emailSpies = (["sendEmail", "sendAccountEmail", "sendScanEmailCall", "sendIdempotentEmailCall"] as const).map(
		(sendFunctionName) => spyOn(emails, sendFunctionName).mockResolvedValue(undefined as never),
	)
	const startPublishWorkflowSpy = spyOn(temporalClient, "startTopicPostPublishWorkflow").mockResolvedValue(
		undefined as never,
	)

	// create a Skill in each of the three ways, and the Releases Topic
	const topicIds = [
		await requestSkillId({
			userId: adminId,
			findingId: await insertFinding({ ownerId: adminId, packageKey: SKILL_PACKAGES.typescript.packageKey }),
		}),
		await createSkillWithForm({ userId: adminId, packageName: SKILL_PACKAGES.vue.packageKey }),
		await insertSkillWithoutTopicKind(adminId),
		await requestReleasesTopicId(adminId),
	]
	for (const topicId of topicIds) {
		const [topicBefore] = await db.select().from(topics).where(eq(topics.id, topicId))

		// two Scans at the same moment, then ten more in a row
		expect(await isExplainerTopicPostDue(topicId)).toBe(true)
		await Promise.all([runExplainerTopicPostSteps(topicId), runExplainerTopicPostSteps(topicId)])
		for (let scanCount = 0; scanCount < 10; scanCount++) {
			await runExplainerTopicPostSteps(topicId)
		}

		// one published link Topic Post by the owner, with its image and its summary for this Topic
		const savedTopicPosts = await loadTopicPosts(topicId)
		expect(savedTopicPosts).toHaveLength(1)
		expect(savedTopicPosts[0]).toMatchObject({
			kind: "link",
			title: EXPLAINER_ARTICLE_TITLE,
			linkUrl,
			authorUserId: adminId,
			html: "",
			version: 1,
			editedAt: null,
			summary: `${topicBefore?.name} ${linkUrl}`,
			imageOrigin: "linkPreview",
		})
		expect(savedTopicPosts[0]?.publishedAt).not.toBeNull()

		// the Topic names its explainer Topic Post, and isn't marked as edited
		const [topicAfter] = await db.select().from(topics).where(eq(topics.id, topicId))
		expect(topicAfter).toMatchObject({
			explainerTopicPostId: savedTopicPosts[0]?.id,
			updatedAt: topicBefore?.updatedAt,
		})
	}

	// no email, no discussion, and none of the steps that follow a user's publish
	expect(emailSpies.flatMap((emailSpy) => emailSpy.mock.calls)).toEqual([])
	expect(startPublishWorkflowSpy).not.toHaveBeenCalled()
	expect(await db.select().from(topicPostDiscussions)).toEqual([])
})

isolatedDatabaseTest(
	"no explainer Topic Post is published without an article, and an ordinary Topic never gets one",
	async () => {
		const { adminId } = await insertAdminWithTeams([])
		const skillTopicId = await insertSkillWithoutTopicKind(adminId)
		expect(await isExplainerTopicPostDue(skillTopicId)).toBe(false)
		expect(await saveExplainerTopicPost(skillTopicId)).toBeNull()

		// the article's own Topic is an ordinary Topic
		await publishExplainerArticle(adminId)
		const [articleTopic] = await db.select().from(topics).where(eq(topics.name, "Documentation"))
		expect(await isExplainerTopicPostDue(articleTopic?.id ?? "")).toBe(false)
		expect(await saveExplainerTopicPost(articleTopic?.id ?? "")).toBeNull()
		expect(await loadTopicPosts(skillTopicId)).toEqual([])
		expect(screenSpy).not.toHaveBeenCalled()
	},
)

isolatedDatabaseTest("an article that is a draft, on a private Topic or deleted changes nothing", async () => {
	const { adminId } = await insertAdminWithTeams([])
	await publishExplainerArticle(adminId)
	const topicId = await insertSkillWithoutTopicKind(adminId)
	await runExplainerTopicPostSteps(topicId)
	const savedTopicPosts = await loadTopicPosts(topicId)
	const newSkillTopicId = await insertSkillWithoutTopicKind(adminId)

	// a Skill that has its explainer Topic Post keeps it, and a new Skill gets none
	const articleTopicPostId = EXPLAINER_ARTICLE.path?.split("/")[5] ?? ""
	const articleChanges = [
		() =>
			db.update(topicPosts).set({ title: "Renamed", publishedAt: null }).where(eq(topicPosts.id, articleTopicPostId)),
		() => db.update(topicPosts).set({ publishedAt: new Date() }).where(eq(topicPosts.id, articleTopicPostId)),
		() => db.update(topics).set({ visibility: "private" }).where(eq(topics.name, "Documentation")),
		() => db.delete(topicPosts).where(eq(topicPosts.id, articleTopicPostId)),
	]
	for (const [changeIndex, changeArticle] of articleChanges.entries()) {
		await changeArticle()

		// the second change only publishes the article again, so that the third change starts with a published article
		if (changeIndex !== 1) {
			await runExplainerTopicPostSteps(topicId)
			await runExplainerTopicPostSteps(newSkillTopicId)
			expect([changeIndex, await loadTopicPosts(topicId)]).toEqual([changeIndex, savedTopicPosts])
			expect(await loadTopicPosts(newSkillTopicId)).toEqual([])
		}
	}
})

isolatedDatabaseTest("a changed article address updates the link of the same Topic Post", async () => {
	const { adminId } = await insertAdminWithTeams([])
	const firstArticleUrl = await publishExplainerArticle(adminId)
	const topicId = await insertSkillWithoutTopicKind(adminId)

	// the owner's own link Topic Post to the same article
	await db.insert(topicPosts).values({
		topicId,
		authorUserId: adminId,
		kind: "link",
		title: "My own link",
		linkUrl: firstArticleUrl,
		publishedAt: new Date(0),
	})
	await runExplainerTopicPostSteps(topicId)
	const [ownerTopicPost, explainerTopicPost] = await loadTopicPosts(topicId)
	expect(explainerTopicPost).toMatchObject({ title: EXPLAINER_ARTICLE_TITLE, linkUrl: firstArticleUrl })

	// make another article the explainer article
	const secondArticleUrl = await publishExplainerArticle(adminId, "Skills, explained")
	expect(secondArticleUrl).not.toBe(firstArticleUrl)
	await runExplainerTopicPostSteps(topicId)
	await runExplainerTopicPostSteps(topicId)
	const [ownerTopicPostAfter, updatedExplainerTopicPost, ...otherTopicPosts] = await loadTopicPosts(topicId)
	expect(otherTopicPosts).toEqual([])
	expect(ownerTopicPostAfter).toEqual(ownerTopicPost)
	expect(updatedExplainerTopicPost).toMatchObject({
		id: explainerTopicPost?.id,
		title: "Skills, explained",
		linkUrl: secondArticleUrl,
		version: 2,
		publishedAt: explainerTopicPost?.publishedAt,
	})
	expect(updatedExplainerTopicPost?.editedAt).not.toBeNull()
	expect(updatedExplainerTopicPost?.summary).toEndWith(secondArticleUrl)
	expect(updatedExplainerTopicPost?.imageHash).not.toBe(explainerTopicPost?.imageHash)

	// an image that the owner uploaded stays after the next change
	await db
		.update(topicPosts)
		.set({ imageOrigin: "uploaded" })
		.where(eq(topicPosts.id, updatedExplainerTopicPost?.id ?? ""))
	const thirdArticleUrl = await publishExplainerArticle(adminId, "Skills in plain words")
	await runExplainerTopicPostSteps(topicId)
	expect((await loadTopicPosts(topicId))[1]).toMatchObject({
		linkUrl: thirdArticleUrl,
		imageHash: updatedExplainerTopicPost?.imageHash,
		imageOrigin: "uploaded",
	})
})

isolatedDatabaseTest("a deleted explainer Topic Post stays deleted, also after a changed address", async () => {
	const { adminId } = await insertAdminWithTeams([])
	await publishExplainerArticle(adminId)
	const topicId = await insertSkillWithoutTopicKind(adminId)
	await runExplainerTopicPostSteps(topicId)

	// delete the Topic Post, run ten more Scans, and change the article's address
	await db.delete(topicPosts).where(eq(topicPosts.topicId, topicId))
	for (let scanCount = 0; scanCount < 10; scanCount++) {
		await runExplainerTopicPostSteps(topicId)
	}
	await publishExplainerArticle(adminId, "Skills, explained")
	await runExplainerTopicPostSteps(topicId)

	// nothing is published again, and only the first Scan screened the page
	expect(await loadTopicPosts(topicId)).toEqual([])
	expect(screenSpy).toHaveBeenCalledTimes(1)
})

isolatedDatabaseTest("a later Scan finishes what failed, and never pays for the same step twice", async () => {
	const { adminId } = await insertAdminWithTeams([])
	await publishExplainerArticle(adminId)
	const topicId = await insertSkillWithoutTopicKind(adminId)

	// the page can't be read, its check fails, the budget is spent, or the page is unsafe
	for (const pageScreen of ["unread", "unchecked", "budgetSpent", "unsafe"] as const) {
		screenSpy.mockResolvedValueOnce(pageScreen)
		await runExplainerTopicPostSteps(topicId)
		expect([pageScreen, await loadTopicPosts(topicId)]).toEqual([pageScreen, []])
	}

	// the next Scan publishes the Topic Post, but the page gives no image and the summary fails
	setImageSpy.mockResolvedValueOnce("none")
	summarizeSpy.mockRejectedValueOnce(new Error("the model is down"))
	await expect(runExplainerTopicPostSteps(topicId)).rejects.toThrow("the model is down")
	const [publishedTopicPost] = await loadTopicPosts(topicId)
	expect(publishedTopicPost).toMatchObject({ imageHash: null, summary: null })
	const pageScreenCount = screenSpy.mock.calls.length

	// the Scan after that adds the image and the summary to the same Topic Post, without checking the page again
	await runExplainerTopicPostSteps(topicId)
	const [completeTopicPost, ...otherTopicPosts] = await loadTopicPosts(topicId)
	expect(otherTopicPosts).toEqual([])
	expect(completeTopicPost).toMatchObject({ id: publishedTopicPost?.id, imageOrigin: "linkPreview", version: 1 })
	expect(completeTopicPost?.summary).not.toBeNull()
	expect(screenSpy).toHaveBeenCalledTimes(pageScreenCount)

	// a Scan of a Topic with a complete Topic Post costs nothing more
	const summaryCallCount = summarizeSpy.mock.calls.length
	await runExplainerTopicPostSteps(topicId)
	expect([screenSpy.mock.calls.length, summarizeSpy.mock.calls.length]).toEqual([pageScreenCount, summaryCallCount])
})

isolatedDatabaseTest(
	"only its Topic's page lists the explainer Topic Post, and the review context stays the same",
	async () => {
		const { adminId, teamIdsByLanguage } = await insertAdminWithTeams(["typescript"])
		const teamId = teamIdsByLanguage.typescript ?? ""
		await publishExplainerArticle(adminId)

		// a Skill with enough Findings to be listed, and a Topic Post that its owner wrote
		const topicId = await insertSkillWithoutTopicKind(adminId)
		await db.insert(teamTopics).values({ teamId, topicId })
		await insertShownFindings({ ownerId: adminId, topicId })
		const [ownerTopicPost] = await db
			.insert(topicPosts)
			.values({
				topicId,
				authorUserId: adminId,
				title: `Kettle notes ${testId}`,
				html: "<p>Water first.</p>",
				publishedAt: new Date(),
			})
			.returning()
		const reviewContextBefore = await buildTopicScanContext({ topicId, purpose: "review" })
		await runExplainerTopicPostSteps(topicId)
		const explainerTopicPost = (await loadTopicPosts(topicId)).find(({ kind }) => kind === "link")
		const ownerTopicPostId = ownerTopicPost?.id ?? ""
		const explainerTopicPostId = explainerTopicPost?.id ?? ""
		expect(explainerTopicPostId).not.toBe("")

		// the Topic's page lists both Topic Posts
		const topicPage = await loadTopicPageTopicPosts(null, topicId, 0)
		expect(topicPage.topicPosts.map(({ id }) => id).toSorted()).toEqual(
			[ownerTopicPostId, explainerTopicPostId].toSorted(),
		)

		// the home page, whose lists show the newest Topic Post of each Topic
		const { homeTopicPostIds, newestTopicPostIds } = await loadHomeCardIds()
		expect(homeTopicPostIds).toContain(ownerTopicPostId)
		expect(newestTopicPostIds).toContain(ownerTopicPostId)
		expect([homeTopicPostIds, newestTopicPostIds].flat()).not.toContain(explainerTopicPostId)

		// the search, for the words of the title and of the summary
		const searchTopicPostIds = async (searchQuery: string): Promise<string[]> =>
			(await searchTopicPosts({ userId: null, isAdmin: false, query: searchQuery, limit: 50 })).map(({ id }) => id)
		expect(await searchTopicPostIds("kettle notes")).toContain(ownerTopicPostId)
		expect(await searchTopicPostIds("carlnotes skills")).not.toContain(explainerTopicPostId)
		expect(await searchTopicPostIds(APP_URL)).not.toContain(explainerTopicPostId)

		// the owner's news
		const newsRows = await loadNewsEventRows({
			group: "own",
			topicIds: {
				own: db.select({ id: topics.id }).from(topics).where(eq(topics.id, topicId)),
				team: null,
				subscribed: null,
			},
			profileUserId: adminId,
			readerUserId: adminId,
			profileReadAccess: "person",
			since: new Date(Date.now() - 60_000),
			until: new Date(Date.now() + 60_000),
			limit: 50,
			offset: 0,
			isWindowCounted: true,
		})
		const newsTopicPostIds = newsRows.filter(({ kind }) => kind === "topicPost").map(({ id }) => id)
		expect(newsTopicPostIds).toContain(ownerTopicPostId)
		expect(newsTopicPostIds).not.toContain(explainerTopicPostId)

		// the profile, its rank dialog, and the Team's page, with their counts
		const { profileTopicPosts, profileTopicPostsPage } = await loadProfileTopicPostCards(adminId, true)
		const { rankChoices } = await loadProfileRankChoicesPage(adminId, { section: "posts", page: 0 })
		const { topicPostCards, topicPostCardsPage } = await loadTeamTopicPostCards(teamId, true, 0)
		expect(profileTopicPosts.map(({ id }) => id)).not.toContain(explainerTopicPostId)
		expect(rankChoices.map(({ id }) => id)).not.toContain(explainerTopicPostId)
		expect(topicPostCards?.map(({ id }) => id)).toEqual([ownerTopicPostId])
		expect(topicPostCardsPage?.totalCount).toBe(1)
		expect(profileTopicPostsPage.totalCount).toBe(profileTopicPosts.length)

		// the sitemap
		const sitemapXml = await toSitemapXml({ appUrl: APP_URL, sitemapName: "topic-posts-1" })
		expect(sitemapXml).toContain(ownerTopicPostId)
		expect(sitemapXml).not.toContain(explainerTopicPostId)

		// the review context stays the same, so no Finding is reviewed again
		expect(await buildTopicScanContext({ topicId, purpose: "review" })).toEqual(reviewContextBefore)
		expect(reviewContextBefore.context).toContain("Water first.")
	},
)

isolatedDatabaseTest("neither the home nor a profile can feature the explainer Topic Post", async () => {
	const { adminId } = await insertAdminWithTeams([])
	await publishExplainerArticle(adminId)
	const topicId = await insertSkillWithoutTopicKind(adminId)
	await insertShownFindings({ ownerId: adminId, topicId })
	await runExplainerTopicPostSteps(topicId)
	const [explainerTopicPost] = await loadTopicPosts(topicId)
	const explainerTopicPostId = explainerTopicPost?.id ?? ""

	// the home's rank dialog doesn't offer the Topic Post, and its route refuses to feature the Topic Post
	const homeOrderApp = toSignedInApp(topicPostHomeOrderRoute, adminId)
	const { candidateTopicPosts } = await (await homeOrderApp.request("/home/topic-posts")).json()
	expect(candidateTopicPosts.map(({ id }: { id: string }) => id)).not.toContain(explainerTopicPostId)
	const homeOrderResponse = await homeOrderApp.request(
		`/topic-posts/${explainerTopicPostId}/home-order`,
		toJsonRequest({ position: 1 }, "PATCH"),
	)
	expect(homeOrderResponse.status).toBe(409)

	// the profile's route refuses the Topic Post too
	const profileOrderResponse = await toSignedInApp(profileOrderRoute, adminId).request(
		"/profile/order",
		toJsonRequest({ section: "posts", moves: [{ id: explainerTopicPostId, position: 1 }] }, "PATCH"),
	)
	expect(profileOrderResponse.ok).toBe(false)
	expect(await loadTopicPosts(topicId)).toMatchObject([{ homeOrder: null, profileOrder: null }])
})

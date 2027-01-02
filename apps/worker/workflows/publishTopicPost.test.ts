// Topic Post publish workflow tests: the steps in order with the wait before the discussion, each step best effort,
// an edit's summary after its quiet wait, and the explainer Topic Post with only its summary
import { beforeEach, expect, mock, test } from "bun:test"
import { TOPIC_POST_DISCUSSION_WAIT_MS } from "@carlnotes/contracts/topicPostDiscussions"
import * as temporalWorkflow from "@temporalio/workflow"

// what the workflow did, in order, the steps a test makes fail, and whether the workflow runs on the patched code
let steps: string[] = []
let failingSteps: string[] = []
let isPatched = true

// the id of the explainer Topic Post if it still needs its summary, or null
let explainerTopicPostId: string | null = null

// one activity that records its call, and fails if a test says so
const toActivity =
	(step: string) =>
	async (topicPostId: string): Promise<void> => {
		steps.push(`${step}:${topicPostId}`)
		if (failingSteps.includes(step)) {
			throw new Error(`${step} failed`)
		}
	}

// the sandbox's activities, timer, and patch marker, replaced before the workflow module loads. every other export
// stays, because the replacement holds for each test file that loads after this one
mock.module("@temporalio/workflow", () => ({
	...temporalWorkflow,
	proxyActivities: () => ({
		prepareTopicPostPreview: toActivity("preview"),
		queueTopicPostSummary: toActivity("queue"),
		writeTopicPostSummary: toActivity("summary"),
		startTopicPostImageRender: toActivity("image"),
		startTopicPostPublishDiscussionActivity: toActivity("discussion"),
		saveExplainerTopicPost: async (topicId: string): Promise<string | null> => {
			await toActivity("explainer")(topicId)
			return explainerTopicPostId
		},
	}),
	sleep: async (milliseconds: number): Promise<void> => {
		steps.push(`sleep:${milliseconds}`)
	},
	patched: () => isPatched,
}))
const {
	refreshTopicPostLinkWorkflow,
	publishExplainerTopicPostWorkflow,
	publishTopicPostWorkflow,
	summarizeTopicPostWorkflow,
} = await import("./publishTopicPost")

// start each test with no step taken, none failing, and the patched code
beforeEach(() => {
	steps = []
	failingSteps = []
	isPatched = true
	explainerTopicPostId = null
})

test("a publish writes the summary at once, starts the image, then waits 15 minutes and starts the discussion", async () => {
	await publishTopicPostWorkflow({ topicPostId: "post-1" })
	expect(steps).toEqual([
		"summary:post-1",
		"image:post-1",
		`sleep:${TOPIC_POST_DISCUSSION_WAIT_MS}`,
		"discussion:post-1",
	])
})

test("a link tries its stored preview before the summary and fallback render", async () => {
	await publishTopicPostWorkflow({ topicPostId: "post-1", isLink: true })
	expect(steps.slice(0, 3)).toEqual(["preview:post-1", "summary:post-1", "image:post-1"])
})
// Exercise the summary handoff after the last activity attempt.
test("an edit queues its summary even when the preview fails", async () => {
	failingSteps = ["preview"]
	await refreshTopicPostLinkWorkflow({ topicPostId: "post-1", previousImageHash: "old" })
	expect(steps).toEqual(["preview:post-1", "queue:post-1"])
})

test("each step is best effort, so a failed step stops none of the steps after it", async () => {
	failingSteps = ["summary", "image", "discussion"]
	await publishTopicPostWorkflow({ topicPostId: "post-1" })
	expect(steps).toEqual([
		"summary:post-1",
		"image:post-1",
		`sleep:${TOPIC_POST_DISCUSSION_WAIT_MS}`,
		"discussion:post-1",
	])
})

test("an edit's summary rewrite waits thirty seconds, then is the summary alone, and its failure keeps the summary the post had", async () => {
	failingSteps = ["summary"]
	await summarizeTopicPostWorkflow({ topicPostId: "post-1" })
	expect(steps).toEqual(["sleep:30000", "summary:post-1"])

	// a rewrite replaying from before the wait's patch summarizes at once
	steps = []
	isPatched = false
	await summarizeTopicPostWorkflow({ topicPostId: "post-1" })
	expect(steps).toEqual(["summary:post-1"])
})

test("the explainer Topic Post gets only its summary, and a failed summary doesn't fail the workflow", async () => {
	explainerTopicPostId = "post-1"
	await publishExplainerTopicPostWorkflow("topic-1")
	failingSteps = ["summary"]
	await publishExplainerTopicPostWorkflow("topic-2")
	expect(steps).toEqual(["explainer:topic-1", "summary:post-1", "explainer:topic-2", "summary:post-1"])

	// expect no summary if the Topic Post already has one or was not published
	steps = []
	explainerTopicPostId = null
	await publishExplainerTopicPostWorkflow("topic-1")
	expect(steps).toEqual(["explainer:topic-1"])
})

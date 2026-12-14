// account close workflow tests: the topic groups run one after another until the last, their tags are purged a hundred
// at a time and their Dashboards rebuilt once before the row goes, and a failed group stops the groups after it, is
// reported, and keeps the row

import { beforeEach, expect, mock, test } from "bun:test"
import type { AccountCloseInput } from "@carlnotes/contracts/accountCloseWork"
import * as temporalWorkflow from "@temporalio/workflow"
import type { ClosingAccountTopicGroup } from "./closeAccountActivities"

// the steps the workflow took, in order, the topic groups each call returns, and whether a group call is running
let workflowSteps: string[] = []
let topicGroups: (ClosingAccountTopicGroup | Error)[] = []
let isTopicGroupRunning = false

// one topic group: the tags and the Dashboard topic of each topic id, with no failure
function toTopicGroup(topicIds: string[], isLastTopicGroup: boolean): ClosingAccountTopicGroup {
	return {
		cacheTags: [...topicIds.map((topicId) => `topic:${topicId}`), "profile:user-1"],
		dashboardTopics: topicIds.map(() => ({ ownerId: "user-1", teamId: null })),
		failureMessages: [],
		isLastTopicGroup,
	}
}

// the sandbox's activities, replaced before the workflow module loads. every other export stays, because the
// replacement holds for each test file that loads after this one
mock.module("@temporalio/workflow", () => ({
	...temporalWorkflow,
	proxyActivities: () => ({
		deleteClosingAccountTopicGroupActivity: async (): Promise<ClosingAccountTopicGroup> => {
			// a group call never starts while another runs
			if (isTopicGroupRunning) {
				throw new Error("two topic groups overlapped")
			}
			isTopicGroupRunning = true
			await Bun.sleep(1)
			isTopicGroupRunning = false

			// the next group, or its failure
			workflowSteps.push("topicGroup")
			const topicGroup = topicGroups.shift()
			if (topicGroup instanceof Error) {
				throw topicGroup
			}
			return topicGroup ?? toTopicGroup([], true)
		},
		purgeClosingAccountCacheTagsActivity: async (cacheTags: string[]): Promise<void> => {
			workflowSteps.push(`purge:${cacheTags.length}`)
		},
		rebuildClosingAccountDashboardsActivity: async (dashboardTopics: unknown[]): Promise<void> => {
			workflowSteps.push(`rebuild:${dashboardTopics.length}`)
		},
		deleteClosedAccountActivity: async (): Promise<void> => {
			workflowSteps.push("deleteRow")
		},
		reportAccountCloseFailureActivity: async ({ failureMessages }: { failureMessages: string[] }): Promise<void> => {
			workflowSteps.push(`report:${failureMessages.join("|")}`)
		},
	}),
}))
const { closeAccountWorkflow } = await import("./closeAccount")

// a close of user-1's own account
const ACCOUNT_CLOSE_INPUT: AccountCloseInput = {
	userId: "user-1",
	actingUserId: "user-1",
	deletedLiteLLMVirtualKey: null,
	analyticsProperties: {},
}

// start each test with no step taken and no group queued
beforeEach(() => {
	workflowSteps = []
	topicGroups = []
	isTopicGroupRunning = false
})

test("the groups run one after another until the last, then the tags are purged, the Dashboards rebuilt, and the row deleted", async () => {
	// 102 topics in groups of four, whose tags with the profile's come to 103
	const topicIds = Array.from({ length: 102 }, (_, index) => `topic-${index}`)
	for (let index = 0; index < topicIds.length; index += 4) {
		topicGroups.push(toTopicGroup(topicIds.slice(index, index + 4), index + 4 >= topicIds.length))
	}

	// 26 groups, two purges of at most a hundred tags, one rebuild of the one owner's Dashboards, then the row
	await closeAccountWorkflow(ACCOUNT_CLOSE_INPUT)
	expect(workflowSteps).toEqual([
		...Array.from({ length: 26 }, () => "topicGroup"),
		"purge:100",
		"purge:3",
		"rebuild:1",
		"deleteRow",
	])
})

test("a failed group stops the groups after it, purges and rebuilds what was deleted, reports, and keeps the row", async () => {
	// a group that deletes two topics, then a group that returns a failure, then a group that never runs
	topicGroups = [
		toTopicGroup(["topic-1", "topic-2"], false),
		{ ...toTopicGroup(["topic-3"], false), failureMessages: ["delete failed"] },
		toTopicGroup(["topic-4"], true),
	]

	// the close fails for good with the group's failure, and the row stays
	const accountCloseFailure = await closeAccountWorkflow(ACCOUNT_CLOSE_INPUT).catch((error: unknown) => error)
	expect(accountCloseFailure).toBeInstanceOf(temporalWorkflow.ApplicationFailure)
	expect((accountCloseFailure as temporalWorkflow.ApplicationFailure).nonRetryable).toBe(true)
	expect(workflowSteps).toEqual(["topicGroup", "topicGroup", "purge:4", "rebuild:1", "report:delete failed"])
})

test("a group whose every attempt failed stops the close the same way", async () => {
	topicGroups = [new Error("the group timed out")]
	await expect(closeAccountWorkflow(ACCOUNT_CLOSE_INPUT)).rejects.toThrow("the group timed out")
	expect(workflowSteps).toEqual(["topicGroup", "report:the group timed out"])
})

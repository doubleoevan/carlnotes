// the stubs of a topic create that the tests share: every step around its writes, with the rows that its inserts return
import { spyOn } from "bun:test"
import { restoreConnectionPool, type SentQuery, toTableRow } from "@carlnotes/db/connectionPoolStub"
import * as monthlyBudgetCutoffs from "@carlnotes/db/monthlyBudgetCutoffs"
import { scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import * as viewerCounts from "@carlnotes/db/viewerCounts"
import * as litellm from "@carlnotes/models/litellm"
import * as screen from "@carlnotes/pipeline/screen"
import * as topicImageRenders from "@carlnotes/pipeline/topicImages/topicImageRenders"
import * as topicIndexing from "@carlnotes/pipeline/topicIndexing"
import * as analytics from "@carlnotes/server/analytics"
import * as authorization from "../authorization"
import * as inviteEmails from "../invite/emails"
import * as userInvites from "../invite/userInvites"
import { stubBudgetConnectionPool } from "../queryBudgetsTestFixtures"
import * as promptVersions from "./promptVersions"
import * as saveHelpers from "./saveHelpers"
import * as saveTopicGate from "./saveTopicGate"

// the new topic's row and its first scan's row, as the create's inserts return them
const CREATED_TOPIC_ROW = toTableRow(topics, { id: "topic-2", ownerId: "user-1", name: "Agents", visibility: "public" })
const FIRST_SCAN_ROW = toTableRow(scans, { id: "scan-2", topicId: "topic-2", ownerId: "user-1", status: "running" })

/**
 * Stubs every step of a topic create around its writes, and the first scan's budget reads, all passing. Returns the
 * queries that the stubbed connection pool is sent.
 */
export function stubTopicCreate(): SentQuery[] {
	restoreConnectionPool()
	const sentQueries = stubBudgetConnectionPool((sentQuery) => {
		if (sentQuery.text.startsWith('insert into "topics"')) {
			return [CREATED_TOPIC_ROW]
		}
		return sentQuery.text.startsWith('insert into "scans"') ? [FIRST_SCAN_ROW] : []
	})

	// the gates and checks before the writes
	spyOn(authorization, "isAllowed").mockResolvedValue(true)
	spyOn(authorization, "topicsRemaining").mockResolvedValue(5)
	spyOn(saveHelpers, "authorizeNewDailyTopic").mockResolvedValue(null)
	spyOn(saveTopicGate, "toTopicSaveRejection").mockResolvedValue(null)
	spyOn(userInvites, "checkTopicInvitees").mockResolvedValue({
		status: "ok",
		invitedUserIdByEmail: new Map(),
		newInvites: [],
		reinvitedEmails: [],
	})
	spyOn(promptVersions, "savePromptVersion").mockResolvedValue(undefined as never)

	// the work that follows the response
	spyOn(topicImageRenders, "startTopicImageRender").mockResolvedValue(undefined as never)
	spyOn(viewerCounts, "addViewer").mockResolvedValue(undefined)
	spyOn(inviteEmails, "startInviteEmails").mockImplementation(() => {})
	spyOn(topicIndexing, "notifyIndexNowOfTopicChange").mockImplementation(() => {})
	spyOn(analytics, "trackEvent").mockImplementation(() => {})

	// the first scan's budget reads, all under their limits, and the source screens
	spyOn(litellm, "isUserLiteLLMKeyBudgetExhausted").mockResolvedValue(false)
	spyOn(authorization, "isMonthlySpendExhausted").mockResolvedValue(false)
	spyOn(monthlyBudgetCutoffs, "isMonthlyBudgetCutoffPassed").mockResolvedValue(false)
	spyOn(screen, "screenPendingSources").mockResolvedValue(undefined)
	return sentQueries
}

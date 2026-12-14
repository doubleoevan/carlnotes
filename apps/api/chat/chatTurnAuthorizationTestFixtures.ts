// the chat turn authorization tests' shared setup: the stored settings rows, the stubbed database that returns
// owner-1's topic, access row, and spend, whether owner-1 is an unverified password account, and user-1's allowed chat
// turn with its reserved spend and key. only tests import it
import { spyOn } from "bun:test"
import { PLUS_USER_ACCESS_ROW, stubConnectionPool, toSpendSumRows, toTableRow } from "@carlnotes/db/connectionPoolStub"
import { toSpendControlOverridesRow } from "@carlnotes/db/dailySpendCutoffTestFixtures"
import { stubRedisClient } from "@carlnotes/db/redisClientStub"
import { topics } from "@carlnotes/db/schema/topics"
import * as litellm from "@carlnotes/models/litellm"
import { stubReservedUserSpend } from "@carlnotes/models/spendReservationTestFixtures"
import * as chatTurnAuthorization from "./chatTurnAuthorization"

// the stored settings row with a chat cutoff of 50 cents and every other setting at its default
export const CHAT_CUTOFF_OVERRIDES_ROW = toSpendControlOverridesRow({ chatCutoffCents: 50 })

// the stored settings row with the unverified accounts switch on and every cutoff at its default
export const UNVERIFIED_SWITCH_ON_ROW = toSpendControlOverridesRow({ isUnverifiedFirstScanLimitOn: true })

// user-1 allowed to chat, as a persisted chat turn that may not edit the topic
export const ALLOWED_CHAT_TURN = {
	status: "allowed",
	userId: "user-1",
	isTopicOwner: false,
	isPersisted: true,
	canEditTopic: false,
} as const

// the gate that allows the chat turn, and whether user-1 owns and may edit the topic, neither by default
export type StubAllowedChatTurnOptions = {
	gateName: "authorizeChatTurn" | "authorizeTeamChatTurn"
	isTopicOwner?: boolean
	canEditTopic?: boolean
}

// the spy on the key load, which the cases read
export type AllowedChatTurnSpies = {
	loadOrProvisionUserLiteLLMKeySpy: ReturnType<typeof spyOn<typeof litellm, "loadOrProvisionUserLiteLLMKey">>
}

/**
 * Stubs an empty Redis, user-1 allowed under the given gate, every turn's largest cost reserved, and sk-user as the key.
 */
export function stubAllowedChatTurn({
	gateName,
	isTopicOwner = false,
	canEditTopic = false,
}: StubAllowedChatTurnOptions): AllowedChatTurnSpies {
	// user-1 may chat under the gate, over a fake Redis
	stubRedisClient()
	spyOn(chatTurnAuthorization, gateName).mockResolvedValue({ ...ALLOWED_CHAT_TURN, isTopicOwner, canEditTopic })

	// every turn's largest cost is reserved, and the key load returns sk-user
	stubReservedUserSpend()
	return {
		loadOrProvisionUserLiteLLMKeySpy: spyOn(litellm, "loadOrProvisionUserLiteLLMKey").mockResolvedValue("sk-user"),
	}
}

// the rows the stubbed database returns for owner-1's chat turn
type OwnerTopicRows = {
	// the owner's scan spend in dollars, and the owner's access row, a plus owner's by default
	scanDollars: string
	ownerAccessRow?: unknown[]
	// the stored settings row, with a chat cutoff of 50 cents by default, or unreadable for a settings read that fails
	overridesRow?: unknown[] | "unreadable"
	// whether the owner signed up with a password and has not verified their email
	isUnverifiedPasswordUser?: boolean
}

/**
 * Stubs an empty Redis and the connection pool to return a public topic owned by owner-1, the owner's access row, the
 * stored settings, the given scan spend, and whether the owner is an unverified password account.
 */
export function stubOwnerTopicRows({
	scanDollars,
	ownerAccessRow = PLUS_USER_ACCESS_ROW,
	overridesRow = CHAT_CUTOFF_OVERRIDES_ROW,
	isUnverifiedPasswordUser = false,
}: OwnerTopicRows): void {
	// the topic row, with only its id, owner, and visibility set
	stubRedisClient()
	const topicRow = toTableRow(topics, { id: "topic-1", ownerId: "owner-1", visibility: "public" })

	// return the scan spend for the scan sum and nothing for the other sums, then the topic row for the topic read
	stubConnectionPool(({ text }) => {
		if (text.includes("sum(")) {
			return toSpendSumRows(text, { 'from "scans"': scanDollars })
		}
		if (text.includes('from "topics"')) {
			return [topicRow]
		}

		// the stored settings for the cutoff read, and the unverified check, which reads users as the access read does
		if (text.includes('from "spend_control_settings"')) {
			return toOverridesRows(overridesRow)
		}
		if (text.includes('"email_verified"')) {
			return isUnverifiedPasswordUser ? [["owner-1"]] : []
		}

		// the owner's access row for the access read, and no rows for any other query
		return text.includes('from "users"') ? [ownerAccessRow] : []
	})
}

// the rows of the stored settings read, which fails for an unreadable row
function toOverridesRows(overridesRow: unknown[] | "unreadable"): unknown[][] {
	if (overridesRow === "unreadable") {
		throw new Error("database unreachable")
	}
	return [overridesRow]
}

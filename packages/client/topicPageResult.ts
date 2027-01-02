import { collectPendingInviteEmails, type PendingInviteEmailsPage } from "@carlnotes/contracts/invites"
import {
	type TopicAccessResponse,
	type TopicResponse,
	topicAccessResponse,
	topicResponse,
} from "@carlnotes/contracts/topics"
import { type ApiResponse, readApiResponse } from "./apiClient"

// Carry the invitation title or the owner's limited Inspection recovery instructions.
export type TopicGate = Pick<TopicAccessResponse, "topicName" | "inspectionRecovery">

// what asking for a topic page got: the topic, the gate in front of it, or no such topic at all
export type TopicPageResult =
	| { status: "visible"; topic: TopicResponse }
	| { status: "gated"; topicGate: TopicGate }
	| { status: "missing" }

/**
 * Read a Topic page without turning a failed request into a missing or private Topic.
 */
export async function readTopicPageResult(
	response: ApiResponse,
	loadPendingInviteEmails?: (cursor: string) => Promise<PendingInviteEmailsPage>,
): Promise<TopicPageResult> {
	if (response.ok) {
		// Validate the page before requesting any extra owner data.
		const topic = await readApiResponse(topicResponse, response)
		// Defer pending addresses unless the owner needs the whole list to save edits.
		if (topic.inviteCursor && loadPendingInviteEmails) {
			topic.inviteEmails = await collectPendingInviteEmails(topic, loadPendingInviteEmails)
		} else if (topic.inviteCursor) {
			topic.areInvitesDeferred = true
		}
		return { status: "visible", topic }
	}
	// reject failed reads before replacing a saved topic with an access result
	if (response.status !== 403 && response.status !== 404) {
		throw new Error(`topic page load failed: ${response.status}`)
	}

	// distinguish an invitation gate from a missing or private topic
	const topicGate = await readTopicGate(response)
	return topicGate ? { status: "gated", topicGate } : { status: "missing" }
}

/**
 * Reads the gate from a topic page or podcast episode page response, or returns null if the response names no gate.
 */
export async function readTopicGate(response: { json: () => Promise<unknown> }): Promise<TopicGate | null> {
	// check the body against the gate's contract instead of trusting it
	const topicGateResult = topicAccessResponse.safeParse(await response.json().catch(() => null))
	if (!topicGateResult.success) {
		return null
	}
	return { topicName: topicGateResult.data.topicName, inspectionRecovery: topicGateResult.data.inspectionRecovery }
}

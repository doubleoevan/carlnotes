// the confirmation an mcp topic edit needs before it makes a topic public, removes a source, or shares a private topic
// with a team: a keyed signature over the edit and its team change, the topic as it stood when previewed, and an
// expiry. a save changes the topic, so a confirmation never matches twice, and an edit made elsewhere since the preview
// voids it
import type { EditableTopicFields } from "@carlnotes/contracts/topicEdits"
import type { ProposeTopicEditPayload } from "@carlnotes/contracts/topicPayloads"
import { isSignedConfirmation, toSignedConfirmation } from "./signedConfirmations"

// the purpose an edit's confirmation is signed under
const TOPIC_EDIT_PURPOSE = "mcp topic edits"

// why an edit needs the user's agreement: it makes the topic public, removes a source, or shares a private topic with a
// team
export type TopicEditConfirmationReason = "goesPublic" | "removesSources" | "sharesWithTeam"

// a team the edit adds the topic to, or takes it off
export type TopicTeamChange = { teamId: string; isOnTeam: boolean }

// who saves the edit, the topic it edits, the edit with its team change, and the topic's fields as they stand
type TopicEditConfirmationOptions = {
	userId: string
	topicId: string
	topicEdit: ProposeTopicEditPayload
	topicTeamChange: TopicTeamChange | null
	editableTopicFields: EditableTopicFields
	pendingInvites?: { count: number; latest: string | null }
}

/**
 * Returns why an edit needs the user's agreement before it saves, empty for an edit that saves at once.
 */
export function toTopicEditConfirmationReasons({
	editableTopicFields,
	topicEdit,
	topicTeamChange,
}: Pick<
	TopicEditConfirmationOptions,
	"editableTopicFields" | "topicEdit" | "topicTeamChange"
>): TopicEditConfirmationReason[] {
	// what the edit widens or takes away
	const isGoingPublic = topicEdit.visibility === "public" && editableTopicFields.visibility !== "public"
	const isRemovingSources = (topicEdit.removeSourceIds ?? []).length > 0
	const isPublicAfterEdit = (topicEdit.visibility ?? editableTopicFields.visibility) === "public"
	const isSharingWithTeam = topicTeamChange?.isOnTeam === true && !isPublicAfterEdit
	return [
		...(isGoingPublic ? (["goesPublic"] as const) : []),
		...(isRemovingSources ? (["removesSources"] as const) : []),
		...(isSharingWithTeam ? (["sharesWithTeam"] as const) : []),
	]
}

/**
 * Returns a confirmation for an edit over the topic as it stands, good for fifteen minutes.
 */
export function toTopicEditConfirmation(
	topicEditConfirmationSubject: TopicEditConfirmationOptions,
	now: number = Date.now(),
): string {
	return toSignedConfirmation({
		purpose: TOPIC_EDIT_PURPOSE,
		subject: toTopicEditSubject(topicEditConfirmationSubject),
		now,
	})
}

/**
 * Returns whether a confirmation was issued for this edit over the topic as it now stands, and has not expired.
 */
export function isTopicEditConfirmed(
	topicEditConfirmationSubject: TopicEditConfirmationOptions,
	confirmation: string,
	now: number = Date.now(),
): boolean {
	const subject = toTopicEditSubject(topicEditConfirmationSubject)
	return isSignedConfirmation({ purpose: TOPIC_EDIT_PURPOSE, subject, confirmation, now })
}

// the edit and the topic's fields a confirmation signs. the sources and invites sort by their own keys, so the same
// topic read twice signs the same
function toTopicEditSubject({
	editableTopicFields,
	...topicEditConfirmationSubject
}: TopicEditConfirmationOptions): Record<string, unknown> {
	const sortedTopicFields = {
		...editableTopicFields,
		sources: [...editableTopicFields.sources].sort((first, second) => first.id.localeCompare(second.id)),
		invites: [...editableTopicFields.invites].sort((first, second) =>
			(first.email ?? "").localeCompare(second.email ?? ""),
		),
	}
	return { ...topicEditConfirmationSubject, editableTopicFields: sortedTopicFields }
}

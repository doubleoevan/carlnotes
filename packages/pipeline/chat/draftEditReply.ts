import type { ChatHistoryTurn, ChatToolCall } from "@carlnotes/contracts/payloads"
import type { TopicDraft } from "@carlnotes/contracts/topicPayloads"

export type TopicDraftEditContext = {
	newTopic: true
	question: string
	history: ChatHistoryTurn[]
	topicDraft?: Partial<TopicDraft>
}

const DRAFT_CORRECTION = "I haven’t made that change to the draft."
const CREATION_CORRECTION = "I haven’t created this topic."
const DRAFT_REFERENCE = /\b(?:the|this|your|our) (?:topic )?(?:draft|prompt)\b/
const REMOVAL_ACTION =
	/\bi(?:'ve| have)?(?: just| already| now)* (?:removed|deleted|cleared|stripped|took|taken|dropped|cut)\b/
const CLAIMED_REMOVAL =
	/\b(?:is|are|was|were|has been|have been|'s|'re) (?:now |already )?(?:gone|removed|deleted|cleared|out) (?:from|of) (?:the|your|this|our) (?:topic )?(?:draft|prompt)\b|\bno longer in (?:the|your|this|our) (?:topic )?(?:draft|prompt)\b/
// separate creating a Topic from editing its draft
const CLAIMED_CREATION =
	/^(?:(?:done|yes|okay)[,!:—– -]+)?(?:i(?:'ve| have)?(?: just| already)? (?:created|launched|started) (?:the|your|this) (?:new )?topic\b|(?:your|this) (?:new )?topic(?: is|'s) (?:now )?(?:live|created|running)[.!]?$)/
// match each field in a claim to its tool argument
const DRAFT_FIELDS: [RegExp, keyof TopicDraft][] = [
	[/\b(?:name|title|renamed)\b/, "name"],
	[/\b(?:prompt|instruction|line|note|sentence|wording|text)\b/, "prompt"],
	[/\b(?:feeds?|sources?)\b/, "sources"],
	[/\b(?:frequency|schedule|daily|weekly)\b/, "frequency"],
	// check access and distribution separately
	[/\b(?:visibility|public|private)\b/, "visibility"],
	[/\bteam\b/, "team"],
	[/\btags?\b/, "tags"],
	[/\binvites?\b/, "inviteEmails"],
	[/\bpodcast\b/, "isPodcastEnabled"],
]

// recognize edits to this draft without treating discussion of a release as a tool claim
function claimsDraftChange(sentence: string, editTarget: string | undefined, isEditRequest: boolean): boolean {
	if (
		/\?$|\b(?:if|would|could|should|might|yesterday|last week|release|changelog|api|example|another product)\b/.test(
			sentence,
		)
	) {
		return false
	}
	// catch a claimed removal even when the subject is the line itself
	if (CLAIMED_REMOVAL.test(sentence)) {
		return true
	}
	if (isEditRequest && /^(?:done|saved)[!.]?$/.test(sentence)) {
		return true
	}
	// require an action tied to this draft when Carl names it directly
	if (DRAFT_REFERENCE.test(sentence)) {
		if (editTarget && /^(?:(?:the|your|this) )?(?:draft|podcast|prompt)\b/.test(editTarget)) {
			return true
		}
		// recognize a line as the object when the draft follows it
		return (
			REMOVAL_ACTION.test(sentence) ||
			/\bi(?:'ve| have)?(?: just| already| now)* (?:saved|updated|changed|edited|added|put|written|wrote|rewrote|replaced|set|switched|disabled|enabled|turned)\b.*\b(?:to|into|on|in) (?:the|your|this|our) (?:topic )?(?:draft|prompt)\b/.test(
				sentence,
			) ||
			/\bdraft (?:now (?:has|says|reads|includes)|(?:has been|is) (?:updated|saved))\b/.test(sentence)
		)
	}
	// limit other first-person statements to a draft field
	if (!editTarget) {
		return false
	}
	return (
		/^(?:(?:your|the|this|an?) )?(?:prompt|title|sources?|feeds?|visibility|frequency|schedule|podcast|tags?|team|draft)\b/.test(
			editTarget,
		) ||
		(isEditRequest && /^it\b/.test(editTarget))
	)
}

// match draft fields to completed writes
function toSavedDraftFields(toolCalls: ChatToolCall[]): Partial<TopicDraft> {
	const savedDraftFields: Partial<TopicDraft> = Object.create(null)
	for (const call of toolCalls) {
		// exclude proposals, rejected writes and source suggestions
		if (call.toolName !== "draftTopic" || !call.output.startsWith("The draft now reads:")) {
			continue
		}
		// let the last write to each field take precedence
		if (call.input && typeof call.input === "object") {
			Object.assign(savedDraftFields, call.input)
		}
	}
	return savedDraftFields
}

function supportsDraftChange(
	sentence: string,
	savedDraftFields: Partial<TopicDraft>,
	initialTopicDraft: Partial<TopicDraft>,
): boolean {
	// separate the field from a description of its subject
	const editTarget = sentence.split(/\b(?:about|called|titled)\b/)[0] ?? sentence
	const isRemoval = CLAIMED_REMOVAL.test(editTarget) || REMOVAL_ACTION.test(editTarget)
	const claimedFields = DRAFT_FIELDS.filter(([pattern]) => pattern.test(editTarget)).map(([, field]) => field)
	// treat an unspecified line removed from a draft as part of its prompt
	if (!claimedFields.length && isRemoval) {
		claimedFields.push("prompt")
	}
	if (!claimedFields.length) {
		return Object.keys(savedDraftFields).length > 0
	}
	// compare concrete values as well as field names
	return claimedFields.every((field) => {
		if (!Object.hasOwn(savedDraftFields, field)) {
			return false
		}
		if (field === "frequency" || field === "visibility") {
			const setting = sentence.match(field === "frequency" ? /\b(daily|weekly)\b/ : /\b(public|private)\b/)?.[1]
			return !setting || savedDraftFields[field] === setting
		}
		// compare the claimed podcast setting with the value Carl saved
		if (field === "isPodcastEnabled" && /\b(?:on|off|enabled|disabled)\b/.test(sentence)) {
			return savedDraftFields[field] === !/\b(?:off|disabled)\b/.test(sentence)
		}
		if (field === "prompt" && isRemoval) {
			// require a removal, even if a tool also appended text
			return confirmsPromptRemoval(sentence, savedDraftFields.prompt, initialTopicDraft.prompt)
		}
		return true
	})
}

// reject an append or a rewrite that still includes the quoted words
function confirmsPromptRemoval(
	sentence: string,
	savedPrompt: string | undefined,
	originalPrompt: string | undefined,
): boolean {
	if (!originalPrompt || typeof savedPrompt !== "string" || savedPrompt.includes(originalPrompt)) {
		return false
	}
	const quotedText = sentence.match(/["“]([^"”]+)["”]/)?.[1]
	return !quotedText || !savedPrompt.toLowerCase().includes(quotedText)
}

/**
 * Checks a New Topic claim against results available when the sentence was spoken.
 */
export function createDraftClaimCheck(toolCalls: ChatToolCall[], context: TopicDraftEditContext) {
	// keep the initial values before the tool writes to the draft
	const initialTopicDraft = { ...context.topicDraft }
	const earlierToolCalls = /\b(?:did you|have you|earlier|previously|last time)\b/i.test(context.question)
		? context.history.flatMap((turn) => turn.toolCalls ?? [])
		: []
	const reportedCorrections = new Set<string>()
	return (
		sentence: string,
		normalizedSentence: string,
		editTarget: string | undefined,
		isEditRequest: boolean,
	): string => {
		// leave genuine follow-up answers about prior saves intact
		const shouldUseHistory =
			earlierToolCalls.length > 0 &&
			!toolCalls.some((call) => call.toolName === "draftTopic") &&
			!/\b(?:just|now)\b/.test(normalizedSentence)
		const relevantToolCalls = shouldUseHistory ? earlierToolCalls : toolCalls
		// check a creation only against this turn, even on a follow-up question
		const isCreationClaim = CLAIMED_CREATION.test(normalizedSentence)
		if (!isCreationClaim && !claimsDraftChange(normalizedSentence, editTarget, isEditRequest)) {
			return sentence
		}
		// require the tool that can make the claimed change
		const isConfirmed = isCreationClaim
			? toolCalls.findLast((call) => call.toolName === "createTopic")?.output.startsWith("Created ")
			: supportsDraftChange(normalizedSentence, toSavedDraftFields(relevantToolCalls), initialTopicDraft)
		if (isConfirmed) {
			return sentence
		}
		// report each correction once without repeating reader text
		const correction = isCreationClaim ? CREATION_CORRECTION : DRAFT_CORRECTION
		if (reportedCorrections.has(correction)) {
			return ""
		}
		reportedCorrections.add(correction)
		return (sentence.match(/^\s*/)?.[0] ?? "") + correction
	}
}

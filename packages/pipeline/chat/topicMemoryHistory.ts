import { toOneLineText } from "@carlnotes/contracts/text"
import { toUtcDay } from "@carlnotes/contracts/time"
import type { TopicMemoryMatch } from "../selectTopicMemories"

// recognize requests for earlier records independently of the writer's choice of search words
const HISTORY_QUESTION =
	/\b(?:history|historical|timeline|chronology|from day one|since the beginning|previous(?:ly)?|used to|did .{1,64} use to|earlier|originally|formerly|in the past|over time|superseded|replaced|prior|back then|once cost|ever (?:cost|charge|say|report|record)|(?:old|first|past|original) (?:[\p{L}\d-]+ ){0,3}(?:prices?|pricing|costs?|values?|records?|wording|versions?|rates?|amounts?|quotes?|plans?)|(?:evolved?|varied|changed) (?:over|since|from)|(?:was|did|were)\b.{0,80}\bbefore)\b/iu

// recognize requests for the full set of recorded prices
const PRICE_RECORD_QUESTION =
	/\b(?:every|all|the full|the complete) (?:[\p{L}\d-]+ ){0,2}(?:prices?|pricing|rates?|charges?|values?) (?:ever|on record|we(?:['’]ve| have)? (?:seen|recorded|tracked))\b/iu

// distinguish a question about a past observation from a request to plan a future date
const PAST_DATE_QUESTION =
	/\b(?:yesterday|last (?:week|month|quarter|year)|\d+ (?:days?|weeks?|months?|years?) ago|(?:did|was|were)\b.{0,80}\b(?:in|as of|on|during|until) (?:(?:19|20)\d\d|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (?:\d{1,2}|\d{4})))\b/i

// distinguish a past cutoff from a price for an entire year
function asksAboutPastPrice(topicRecordQuestion: string): boolean {
	const priceQuestion = topicRecordQuestion.replace(/^(?:could|would) you (?:please )?/i, "")
	if (/\b(?:will|should|would|could|going to)\b/i.test(priceQuestion)) {
		return false
	}
	// require a payment verb directly before a time reference to exclude phrases like “paid plan”
	if (
		/\b(?:paid|charged) (?:before\b|(?:on|as of|in|during) (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b)/i.test(
			topicRecordQuestion,
		)
	) {
		return true
	}
	const priceYearMatch =
		/\b(?:prices?|pricing|costs?|rates?|paid|charged)\s+(in|before|during|as of|until|on)\s+((?:19|20)\d\d)\b/i.exec(
			topicRecordQuestion,
		)
	if (!priceYearMatch) {
		return false
	}
	// the period before this year ended on the last day of the prior year
	const cutoffYear = Number(priceYearMatch[2])
	const currentUtcYear = new Date().getUTCFullYear()
	return cutoffYear < currentUtcYear || (cutoffYear === currentUtcYear && priceYearMatch[1]?.toLowerCase() === "before")
}

/**
 * Checks for an explicit request to see prior Topic Memory records.
 */
export function isTopicMemoryHistoryQuestion(chatQuestion: string): boolean {
	// remove references to the conversation itself
	const topicRecordQuestion = chatQuestion
		// Keep implementation questions about an app feature separate from requests for earlier records.
		.replace(
			/\b(?:add|implement|build|enable|support|design|store) (?:a |an |the )?(?:undo|redo|command|revision|navigation|search|browser|version) history\b/gi,
			"",
		)
		// distinguish a proposed schedule from an account of what happened
		.replace(
			/\btimeline (?:for|to) [^?.!]{0,50}\b(?:next|upcoming|future|planned|tomorrow|launching|releasing|deploying)\b/gi,
			"",
		)
		.replace(/\btimeline (?:for|of) (?:our |my |the |a )?(?:next|upcoming|future|planned)\b/gi, "")
		.replace(
			/\b(?:draft|plan|create|prepare|build|propose|suggest|outline|sketch) (?:a |the )?(?:release|launch|project|deployment|rollout) timeline\b/gi,
			"",
		)
		// a date on the Findings to summarize is a source filter
		.replace(/\byesterday(?:['’]s)? (?=(?:topic )?(?:findings|scans|brews|reports|news|updates)\b)/gi, "")
		.replace(
			/\b(?:last|past|previous|prior) (?:day|week|month|quarter|year)(?:['’]s)? (?=(?:topic )?(?:findings|scans|brews|reports|news|updates)\b)/gi,
			"",
		)
		.replace(
			/\b((?:findings|scans|brews|reports|news|updates) (?:from |for |over |in |since )?(?:the )?)(?:yesterday|(?:last|past|previous|prior) (?:day|week|month|quarter|year))\b/gi,
			"$1",
		)
		// keep migration instructions separate from questions about earlier records
		.replace(
			/\b(?:migrate|upgrade|update|switch|move) from (?:(?:a|an|the|my|our|your|their|its) )?(?:previous|prior|earlier|old|older|original) (?:versions?|releases?|implementation)\b/gi,
			"",
		)
		// retain a cutoff such as “before March” or “before it changed”
		.replace(
			/\b(?:you|I) (?:say|said|ask|asked|suggested|recommended|mentioned) (?:before|earlier|previously)(?=\s+about\b|[?!.]*\s*$)/gi,
			"",
		)
		.replace(
			/\b(?:previous|last|earlier|prior|original) (?:answer|response|message|reply|question|recommendation|suggestion|explanation)\b/gi,
			"",
		)
		.replace(/\b(?:open|clear|delete|show) (?:my |our |the )?(?:chat|conversation) history\b/gi, "")
		.replace(/^(?:open|clear|delete|show) (?:my|our) history[.!?]?$/i, "")

	// Exclude instructions to skip historical records after removing conversation references.
	if (
		/\b(?:no history|(?:exclude|skip|without|ignore|omit|do not (?:show|include)|don't (?:show|include)) (?:the |any )?(?:history|earlier|previous|old|superseded)|(?:current|latest) (?:price |value |rate )?only)\b/i.test(
			topicRecordQuestion,
		)
	) {
		return false
	}

	// leave a request to define a timeline on the ordinary chat path
	return (
		!/^(?:what is|define) (?:a |an )?.{0,40}\b(?:timeline|chronology)\??$/i.test(topicRecordQuestion) &&
		(HISTORY_QUESTION.test(topicRecordQuestion) ||
			PRICE_RECORD_QUESTION.test(topicRecordQuestion) ||
			PAST_DATE_QUESTION.test(topicRecordQuestion) ||
			asksAboutPastPrice(topicRecordQuestion))
	)
}

type TopicMemoryHistoryOptions = {
	topicMemories: TopicMemoryMatch[]
	isSpoken: boolean
	hasSpokenIntroduction?: boolean
	isSearchUnavailable: boolean
	isSearchExhausted: boolean
}

/**
 * Quotes only checked evidence and states what the observations cannot establish.
 */
export function toTopicMemoryHistoryReply({
	topicMemories,
	isSpoken: isSpokenChatTurn,
	hasSpokenIntroduction = false,
	isSearchUnavailable,
	isSearchExhausted,
}: TopicMemoryHistoryOptions): string {
	const historyLimitMessage = toHistorySearchLimit({ isSearchUnavailable, isSearchExhausted })
	if (hasSpokenIntroduction && !topicMemories.length) {
		return `${historyLimitMessage} Other records may exist.`
	}
	if (!topicMemories.length) {
		return `${historyLimitMessage} I could not verify a matching record. Other records may exist.`
	}

	// keep each source beside the statement it supports
	const observedTopicMemories = topicMemories.toSorted(
		(firstTopicMemory, secondTopicMemory) =>
			firstTopicMemory.firstSeenAt.getTime() - secondTopicMemory.firstSeenAt.getTime(),
	)
	if (isSpokenChatTurn) {
		return toSpokenHistoryReply(observedTopicMemories, historyLimitMessage, hasSpokenIntroduction)
	}

	// distinguish recorded wording from an actual event
	const writtenObservations = observedTopicMemories.map(toWrittenObservation)
	const wordingComparison = toWordingComparison(observedTopicMemories)
	return [
		historyLimitMessage,
		...writtenObservations,
		wordingComparison,
		"These observations cannot establish whether or when anything changed. Other records may exist.",
	]
		.filter(Boolean)
		.join("\n\n")
}

function toHistorySearchLimit({
	isSearchUnavailable,
	isSearchExhausted,
}: Pick<TopicMemoryHistoryOptions, "isSearchUnavailable" | "isSearchExhausted">): string {
	if (isSearchUnavailable) {
		return "Part of the search was unavailable."
	}
	return isSearchExhausted ? "The search reached its limit." : "This search covers only part of the record."
}

type CitedObservationOptions = { claimText: string; findingUrl: string }

/**
 * Keeps source text from introducing links or formatting in a verified quote.
 */
export function toCitedObservation({ claimText, findingUrl }: CitedObservationOptions): string {
	const quotedClaimText = toOneLineText(claimText).replace(/([\\*_[\]<>~`])/g, "\\$1")
	const topicFindingUrl = new URL(findingUrl).href.replaceAll("(", "%28").replaceAll(")", "%29")
	return `“${quotedClaimText}” [Source](${topicFindingUrl})`
}

// keep the status and dates with the citation
function toWrittenObservation(topicMemory: TopicMemoryMatch): string {
	const citedObservation = toCitedObservation({ claimText: topicMemory.text, findingUrl: topicMemory.citation.url })
	const topicMemoryLabel = topicMemory.status === "outdated" ? "Earlier record, superseded" : "Record"
	const topicMemoryDisputeLabel = topicMemory.isDisputed ? " (disputed)" : ""
	const observationDates = `First observed ${toUtcDay(topicMemory.firstSeenAt)}, last observed ${toUtcDay(topicMemory.lastSeenAt)}.`
	return `${topicMemoryLabel}${topicMemoryDisputeLabel} — ${citedObservation}. Event date ${topicMemory.factDate ?? "unknown"}. ${observationDates}`
}

function toSpokenHistoryReply(
	topicMemories: TopicMemoryMatch[],
	historyLimitMessage: string,
	hasSpokenIntroduction: boolean,
): string {
	// never speak a superseded claim without its replacement
	const shortTopicMemories = topicMemories.filter(
		(topicMemory) => topicMemory.text.length <= 100 && !/https?:|www\.|[.!?]\s/i.test(topicMemory.text),
	)
	const currentTopicMemories = shortTopicMemories.filter((topicMemory) => topicMemory.status === "active")
	const earlierTopicMemory = shortTopicMemories.find((topicMemory) =>
		currentTopicMemories.some((currentTopicMemory) =>
			currentTopicMemory.groupTopicMemoryIds.includes(topicMemory.replacement?.id ?? ""),
		),
	)
	const replacementTopicMemory = currentTopicMemories.find((currentTopicMemory) =>
		currentTopicMemory.groupTopicMemoryIds.includes(earlierTopicMemory?.replacement?.id ?? ""),
	)
	const spokenTopicMemories =
		!hasSpokenIntroduction && earlierTopicMemory && replacementTopicMemory
			? [earlierTopicMemory, replacementTopicMemory]
			: currentTopicMemories.slice(0, hasSpokenIntroduction ? 1 : 2)

	// speak each claim with its status and no links
	const spokenTopicMemoriesText = spokenTopicMemories.map((topicMemory) => {
		const topicMemoryLabel = topicMemory.status === "outdated" ? "An earlier, superseded record" : "One record"
		return `${topicMemoryLabel}${topicMemory.isDisputed ? " under dispute" : ""} says “${toOneLineText(topicMemory.text)}”`
	})
	return [historyLimitMessage, ...spokenTopicMemoriesText].join(" ")
}

// describe a one-word revision without inferring that the fact itself changed
function toWordingComparison(topicMemories: TopicMemoryMatch[]): string {
	if (topicMemories.length !== 2) {
		return ""
	}

	// require the two records to be linked directly
	const earlierTopicMemory = topicMemories.find((topicMemory) => topicMemory.replacement)
	const currentTopicMemory = topicMemories.find((topicMemory) => topicMemory.id === earlierTopicMemory?.replacement?.id)
	if (!earlierTopicMemory || !currentTopicMemory || earlierTopicMemory.replacedById !== currentTopicMemory.id) {
		return ""
	}

	// compare the exact words and omit ambiguous edits
	const earlierClaimWords = earlierTopicMemory.text.split(/\s+/)
	const currentClaimWords = currentTopicMemory.text.split(/\s+/)
	if (earlierClaimWords.length !== currentClaimWords.length) {
		return ""
	}

	// identify a single change in both directions
	const changedClaimWords = earlierClaimWords.filter(
		(earlierClaimWord, claimWordIndex) => earlierClaimWord !== currentClaimWords[claimWordIndex],
	)
	const previousClaimWord = changedClaimWords[0]
	const replacementWord = currentClaimWords.find(
		(currentClaimWord, claimWordIndex) => currentClaimWord !== earlierClaimWords[claimWordIndex],
	)

	// compare words only, excluding prices, dates and punctuation
	if (changedClaimWords.length !== 1 || !previousClaimWord || !replacementWord) {
		return ""
	}
	if (!/^\p{L}+$/u.test(previousClaimWord) || !/^\p{L}+$/u.test(replacementWord)) {
		return ""
	}
	return `The wording is the same except for “${previousClaimWord}” and “${replacementWord}”.`
}

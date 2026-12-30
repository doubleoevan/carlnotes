import { toUtcDay } from "@carlnotes/contracts/time"
import { supportsTopicMemory, type TopicMemoryMatch } from "../selectTopicMemories"
import type { RetrievedFinding } from "./retrieveFindings"
import { toCitedObservation } from "./topicMemoryHistory"

// keep the writer's current answer or advice beside verified observations
const CURRENT_ANSWER_OR_ADVICE_QUESTION =
	/\b(?:current(?:ly)? (?:price|rate|cost|status|value|plan|findings?)|latest (?:price|rate|cost|status|value|findings?)|(?:costs?|pay|charge|price|is it|is [\w-]+) (?:today|now)|(?:what|how much) (?:is|does)\b[^?.]{0,64}\b(?:now|today|currently)|recommend|suggest|advise|next steps?|what should|what can (?:I|we) do|plan for|draft (?:a |the )?(?:plan|email|response))\b/i

/**
 * Checks whether a history question also asks for a current answer or advice.
 */
export function asksForCurrentAnswerOrAdvice(chatQuestion: string): boolean {
	return CURRENT_ANSWER_OR_ADVICE_QUESTION.test(chatQuestion)
}

// distinguish claims of historical coverage from ordinary limits like "only $21"
const HISTORY_COVERAGE_TERMS =
	/\b(?:complete(?:ly)?|exhaustive|entire|definitive|every(?:thing)?|all|sole|full|earliest|begins? and ends?|rule out|no gaps?|without gaps?)\b/i
const HISTORY_SUBJECT_TERMS =
	/\b(?:histor\w*|records?|archives?|period|sequence|earlier|prior|previous\w*|superseded|ever|existed|tracked|observed|recorded|predates?|other (?:prices?|entries|rates?|amounts?|records?|sources?|matches|results?))\b/i
const TIME_SPAN_WORDS = /\b(?:period|sequence)\b/gi
const LIST_ITEM_BREAK = /\r?\n(?=[ \t]*(?:[-+*•]|\d+[.)])[ \t]+)/
const DENIES_OTHER_RECORDS =
	/\b(?:(?:no|never|nothing|none|not (?:any|a single)|wasn’t|wasn't|weren't|didn't find|couldn't find)(?: [\w'-]+){0,3} (?:earlier|prior|previous|other|more|superseded|predates?|exists?|ever|records?|changed)|(?:only|first|last|sole)(?: [\w-]+){0,2} (?:record|on record|ever|in (?:the )?history)|never (?:changed|varied)|nothing (?:came |goes )?before)\b/i

// recognize standalone work instructions without excusing any claim that follows them
const PREVIOUS_WORK_INSTRUCTION =
	/^(?:[-+*•] |\d+[.)] )?(?:please )?(?:run|re-?run|repeat|retry|check|review) (?:all|every) (?:the )?(?:earlier|prior|previous|previously (?:failed|failing|skipped|blocked|deferred)) (?:tests?|checks?|tasks?|jobs?|suites?|changes?|steps?)(?: before (?:deploying|shipping|launch|release|deployment))?[.!]?$/i

// distinguish a completed run from advice to put a later decision on record
const WORK_RESULT_BEFORE_ADVICE =
	/\b(?:all (?:the )?(?:(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) )?(?:tests|checks|tasks|builds|suites|jobs)|every (?:test|check|task|build|suite|job)) (?:(?:has|have) )?(?:passed|failed|completed|finished|succeeded)[,;] (?:so |then )/gi

// keep historical assertions together even when a writer spreads them over several lines
function claimsFullCoverage(replySentence: string, replyWords: string): boolean {
	const sentenceWords = replyWords.replace(WORK_RESULT_BEFORE_ADVICE, " ")
	if (!HISTORY_COVERAGE_TERMS.test(sentenceWords) || !HISTORY_SUBJECT_TERMS.test(sentenceWords)) {
		return false
	}
	// A list can mention a full test run in one task and a waiting period in another.
	if (HISTORY_SUBJECT_TERMS.test(sentenceWords.replace(TIME_SPAN_WORDS, ""))) {
		return true
	}
	// keep direct claims of uninterrupted coverage even across a line break
	if (/\b(?:complete|full|entire|whole|every|all)\W+(?:\d+[.)] )?(?:period|sequence)\b/i.test(sentenceWords)) {
		return true
	}
	return replySentence
		.split(LIST_ITEM_BREAK)
		.some((replyListItem) => HISTORY_COVERAGE_TERMS.test(replyListItem) && HISTORY_SUBJECT_TERMS.test(replyListItem))
}

/**
 * Rejects unsupported conclusions even if the writer volunteered them on an ordinary turn.
 */
function claimsCompleteHistory(replySentence: string): boolean {
	const sentenceWords = replySentence
		.replace(/https?:\/\/\S+/gi, "")
		.replace(/[*_\x60]/g, "")
		.replaceAll("’", "'")
		// exclude complete task lines before joining a historical assertion split across bullets
		.split(/\r?\n/)
		.filter((replyLine) => !PREVIOUS_WORK_INSTRUCTION.test(replyLine.trim()))
		.join(" ")
		.replace(/\s+/g, " ")
		// distinguish a limit on date precision from a claim that no more records exist
		.replace(
			/\bno more (precise|specific|exact) (day|date|time|month) ((?:(?:is|was) )?(?:given|shown|listed|provided|specified))(?=[.,;!?)\]]|$)/gi,
			"no $1 $2 $3",
		)
	// requesting a review of records says nothing about what the search covered
	if (
		/^\s*(?:please )?(?:check|review|compare|read|verify|back up|archive|export|copy|encrypt|restore|sync) (?:all|every|the full) (?:the )?(?:available )?(?:records?|history|archives?)(?: before (?:you )?(?:decide|act|commit|buy|renew|deciding|acting|buying|renewing|deployment|release|deploying|launch|shipping))?[.!]?\s*$/i.test(
			sentenceWords,
		)
	) {
		return false
	}
	// distinguish an absolute conclusion from a reference to one price
	return (
		DENIES_OTHER_RECORDS.test(sentenceWords) ||
		claimsFullCoverage(replySentence, sentenceWords) ||
		/\b(?:(?:has|have) (?:remained|stayed|always been|never been)|(?:unchanged|stable|constant) since|never (?:another|any other|had|cost|charged|was|been)|always (?:been|cost|charged|was)|nothing (?:else|more)(?! (?:is )?(?:needed|required|necessary))|that's (?:all|it)|no more (?:matches|results)|everything (?:we|I)|every last|all (?:we|I) (?:have|found|know)|none (?:exist|remain)|(?:complete|full|entire) (?:price |historical )?timeline)\b/i.test(
			sentenceWords,
		)
	)
}

// keep line breaks on the following sentence in both the stream and the final answer
export const SENTENCE_BREAK = /(?<=[.!?])(?=\s)|(?<=[。！？])|(?=\r?\n\r?\n)/g
const PAST_OBSERVATION =
	/\b(?:histor\w*|records?|earlier|prior|previous\w*|superseded|used to|observed|formerly|changed|in the past|was|were|had|once|back then|rose|fell|since|until|before (?:the price|then)|(?:19|20)\d\d)\b/i
// distinguish a request for advice from a statement about what happened
const ADVICE_REQUEST = /\b(?:recommend|suggest|advise|next steps?|what should|what can (?:I|we) do|advice)\b/i
const ADVICE_START =
	/^(?:check|confirm|review|ask|contact|verify|compare|recheck|consider|set|visit|open|look at|use|monitor|add|track|schedule|try|plan|test|start|I (?:recommend|suggest|advise)|you (?:can|should|could)|we should)\b/i
const FACTUAL_ADVICE_TERMS =
	/\b(?:because|given that|at launch|costs?|charged?|charges|paid|dollars?|euros?|pounds?|cents?|is|are|has|have|shows?|says?|reported|listed|priced|included|started|launched|offered|did|used|guaranteed|always|never)\b/i
const PRICE_AMOUNT = /(?:[$€£¥]\s?\d+(?:[.,]\d+)*|\b\d+(?:[.,]\d+)*\s?(?:USD|EUR|GBP|JPY)\b)/gi

/**
 * Holds claims of complete history, prices and unfinished citations for review before display.
 */
export function needsAnswerCheck(replySentence: string): boolean {
	return claimsCompleteHistory(replySentence) || !!replySentence.match(PRICE_AMOUNT) || /\[[^\]]*$/.test(replySentence)
}

// keep new claims out of a source label whose URL alone has been verified
function toCheckedCitationLabel(replyClause: string): string {
	return replyClause.replace(
		/\[([^\]]*)]\((https?:\/\/[^)]+)\)/g,
		(citationText: string, citationLabel: string, findingUrl: string) =>
			/^(?:current price|price|source|current|finding|link|details)$/i.test(citationLabel)
				? citationText
				: `[Source](${findingUrl})`,
	)
}

// compare current wording without moving the speaker's time reference into the claim
function toCurrentWording(claimText: string): string {
	return claimText
		.replace(/\b(?:now|today|currently)\b/gi, "")
		.replace(/\s+([.!])/g, "$1")
		.trim()
}

type CurrentAnswerEvidence = { currentFindings: RetrievedFinding[]; isSpokenChatTurn: boolean }
type CurrentClauseOptions = CurrentAnswerEvidence & { replyClause: string }
type CitedCurrentPriceOptions = CurrentAnswerEvidence & { writerAnswer: string }
type MixedClausesOptions = CitedCurrentPriceOptions & { shouldIncludeAdvice: boolean; citedCurrentPrice: string }
type MixedAnswerOptions = CitedCurrentPriceOptions & { chatQuestion: string }
type OrdinaryAnswerOptions = CitedCurrentPriceOptions & {
	chatQuestion: string
	isMixedQuestion: boolean
	priceSubject?: string
	deliveredTopicMemories: ReadonlyMap<string, TopicMemoryMatch>
}

// compare the words of the claim without its citation or Markdown emphasis
function toCurrentClaimText(replyClause: string): string {
	return replyClause
		.replace(/\[[^\]]*]\(https?:\/\/[^)]+\)/g, "")
		.replace(/[*_\x60]/g, "")
		.trim()
}

// keep the writer's current wording only when the entire claim matches its cited Finding
function toCurrentClause({ replyClause, currentFindings, isSpokenChatTurn }: CurrentClauseOptions): string {
	const sourceUrls = replyClause.match(/https?:\/\/[^\s)\]<>]+/g) ?? []
	const replyClaim = toCurrentClaimText(replyClause)
	const quotedPrice = replyClaim.match(PRICE_AMOUNT)?.[0]
	// keep a spoken answer free of links
	if (isSpokenChatTurn ? sourceUrls.length > 0 : sourceUrls.length !== 1) {
		return ""
	}
	// match a written citation or an unambiguous spoken price
	const matchingFindings = currentFindings.filter((currentFinding) =>
		isSpokenChatTurn
			? !!quotedPrice && `${currentFinding.title} ${currentFinding.text}`.includes(quotedPrice)
			: currentFinding.url === sourceUrls[0],
	)
	const currentFinding = matchingFindings[0]
	if (!currentFinding || matchingFindings.length !== 1) {
		return ""
	}
	// validate all amounts, units, negation and attribution together
	const { url: findingUrl, findingId, title: findingTitle, text: findingText } = currentFinding
	const findingCitation = {
		url: findingUrl,
		findingId,
		title: findingTitle && toCurrentWording(findingTitle),
		snippet: toCurrentWording(findingText),
	}
	return supportsTopicMemory(toCurrentWording(replyClaim), findingCitation) ? toCheckedCitationLabel(replyClause) : ""
}

/**
 * Identifies direct current price questions, leaving comparisons and additional requests to the writer.
 */
export function toCurrentPriceSubject(chatQuestion: string): string | undefined {
	const priceQuestion = chatQuestion
		.trim()
		.replace(
			/\s+(?:please )?(?:cite|include|link to) (?:the |your )?(?:current |latest )?(?:finding|source|citation)s?[.!]?$/i,
			"",
		)
		.replace(/[?.!]+$/, "")
	// require the question to ask for a single product by name
	const priceSubject =
		/^(?:how much|what) does (.{1,80}?) (?:currently cost|cost (?:today|now|currently))$/i.exec(priceQuestion)?.[1] ??
		/^(?:what is|what's) (?:the )?(?:current|latest) (?:price|cost) (?:of|for) (.{1,80}?)$/i.exec(priceQuestion)?.[1]
	if (priceSubject && /^[\p{L}\p{N}][\p{L}\p{N} .&'-]*$/u.test(priceSubject)) {
		return priceSubject.toLowerCase()
	}
}

type ToDirectPriceAnswerOptions = CurrentAnswerEvidence & { priceSubject: string; checkedAnswer: string }

// quote one clear current price if the writer missed the requested subject or cited an older amount
function toDirectPriceAnswer({
	priceSubject,
	checkedAnswer,
	currentFindings,
	isSpokenChatTurn,
}: ToDirectPriceAnswerOptions): string {
	const priceFindings = currentFindings.filter(({ text: findingText, title: findingTitle }) =>
		[findingTitle, findingText].some(
			(findingPassage) => findingPassage?.toLowerCase().includes(priceSubject) && findingPassage.match(PRICE_AMOUNT),
		),
	)
	const priceFinding = priceFindings[0]
	if (!priceFinding || priceFindings.length !== 1) {
		return checkedAnswer
	}
	// never fill a gap with a different product, a disputed price or a condition we would have to infer
	const priceStatement = toCurrentPriceStatement(priceFinding)
	const currentPriceMatch = priceStatement?.match(
		/^(.{1,80}?) (?:now |currently )?costs? (?:now |currently )?([$€£¥]\s?\d+(?:[.,]\d+)*)(?: per [\p{L}-]+){0,2}(?: now| currently)?[.!]?$/iu,
	)
	if (!priceStatement || currentPriceMatch?.[1]?.toLowerCase() !== priceSubject || !currentPriceMatch[2]) {
		return checkedAnswer
	}
	// require a complete supported sentence and a safe URL even in speech
	const { url: findingUrl, findingId, title: findingTitle, text: findingText } = priceFinding
	if (!supportsTopicMemory(priceStatement, { url: findingUrl, findingId, title: findingTitle, snippet: findingText })) {
		return checkedAnswer
	}
	// retain a correctly sourced answer in the writer's own words
	const answerPrices = checkedAnswer.match(PRICE_AMOUNT)
	const citedUrls = checkedAnswer.match(/https?:\/\/[^\s)\]<>]+/g) ?? []
	const hasCurrentSource = isSpokenChatTurn ? !citedUrls.length : citedUrls.length === 1 && citedUrls[0] === findingUrl
	// compare the whole price sentence even if the writer put its link in the following sentence
	const priceSentence = checkedAnswer.split(SENTENCE_BREAK).find((replySentence) => replySentence.match(PRICE_AMOUNT))
	if (
		hasCurrentSource &&
		answerPrices?.length === 1 &&
		priceSentence &&
		supportsTopicMemory(toCurrentWording(toCurrentClaimText(priceSentence)), {
			url: findingUrl,
			findingId,
			title: null,
			snippet: toCurrentWording(priceStatement),
		})
	) {
		return checkedAnswer
	}
	return isSpokenChatTurn ? priceStatement : toCitedObservation({ claimText: priceStatement, findingUrl })
}

// select a short, explicit statement of the current price from one Finding
function toCurrentPriceStatement({
	title: findingTitle,
	text: findingText,
}: Pick<RetrievedFinding, "title" | "text">): string | undefined {
	// never choose between prices or qualifications that differ within one Finding
	const pricePassages = new Set(
		[findingTitle, findingText].filter((findingPassage) => findingPassage?.match(PRICE_AMOUNT)),
	)
	const [pricePassage] = pricePassages
	if (pricePassages.size !== 1 || !pricePassage) {
		return
	}
	// require a complete statement of the current price without additional claims
	if (
		pricePassage.length > 160 ||
		/https?:|www\.|[.!?]\s/i.test(pricePassage) ||
		pricePassage.match(PRICE_AMOUNT)?.length !== 1
	) {
		return
	}
	// reject historical or exhaustive statements even when they include a current date
	if (PAST_OBSERVATION.test(pricePassage) || claimsCompleteHistory(pricePassage)) {
		return
	}
	return /\b(?:now|currently|current)\b/i.test(pricePassage) ? pricePassage : undefined
}

// recover a separately cited current price when the writer joined it to past observations
function toCitedCurrentPrice({ writerAnswer, currentFindings, isSpokenChatTurn }: CitedCurrentPriceOptions): string {
	const citedFindingUrls = writerAnswer.match(/https?:\/\/[^\s)\]<>]+/g) ?? []
	const statedPrices = writerAnswer.match(PRICE_AMOUNT)
	if (!statedPrices) {
		return ""
	}
	// confine written quotes to the supplied Finding URLs
	const citedPrices = currentFindings.flatMap((currentFinding) => {
		const { url: findingUrl, title: findingTitle, text: findingText, findingId } = currentFinding
		if (!isSpokenChatTurn && !citedFindingUrls.some((citedUrl) => citedUrl === findingUrl)) {
			return []
		}
		// keep the original units and qualifications
		const currentPriceStatement = toCurrentPriceStatement(currentFinding)
		if (!currentPriceStatement) {
			return []
		}
		// require a matching amount and independently supported wording
		const findingPrice = currentPriceStatement.match(PRICE_AMOUNT)?.[0]
		if (!findingPrice || !statedPrices.some((quotedPrice) => quotedPrice === findingPrice)) {
			return []
		}
		// verify the citation against the complete assertion
		if (
			!supportsTopicMemory(currentPriceStatement, {
				url: findingUrl,
				findingId,
				title: findingTitle,
				snippet: findingText,
			})
		) {
			return []
		}
		// keep the written citation out of speech
		return [
			isSpokenChatTurn ? currentPriceStatement : toCitedObservation({ claimText: currentPriceStatement, findingUrl }),
		]
	})
	return citedPrices.length === 1 ? (citedPrices[0] ?? "") : ""
}

// separate a standalone action from factual claims in its introduction and explanation
function toAdviceClause(replyClause: string, citedCurrentPrice: string): string {
	// keep a condition with its action only when it adds no new factual claim
	const conditionalAdvice = /^if ([^,;:—–]+),\s+(.+)$/i.exec(replyClause)
	const conditionText = conditionalAdvice?.[1]
	if (conditionText && conditionalAdvice?.[2]) {
		const conditionWords = conditionText.replace(PRICE_AMOUNT, (budgetAmount) =>
			citedCurrentPrice.match(PRICE_AMOUNT)?.includes(budgetAmount) ? "the price" : budgetAmount,
		)
		// reject unverified figures and claims in the condition before extracting its action
		if (
			/\d|https?:|www\.|\b(?:if|unless|not|no|never)\b/i.test(conditionWords) ||
			PAST_OBSERVATION.test(conditionWords) ||
			FACTUAL_ADVICE_TERMS.test(conditionWords) ||
			claimsCompleteHistory(conditionWords)
		) {
			return ""
		}
		// preserve a single condition without turning nested alternatives into a command
		const conditionalAction = toStandaloneAdvice(conditionalAdvice[2])
		return conditionalAction ? `If ${conditionText} — ${conditionalAction}` : ""
	}
	return toStandaloneAdvice(replyClause)
}

function toStandaloneAdvice(replyClause: string): string {
	// never turn an example of what to avoid into a recommendation
	if (
		/\b(?:not|no|never|\w+n['’]t|avoid|against|refrain|wrong|unsafe|outdated|unless|if|provided|providing|assuming|in case|as long as|only when|instead of|rather than|bad idea)\b/i.test(
			replyClause,
		)
	) {
		return ""
	}
	// look for a self-contained action after the introduction
	const adviceParts = replyClause.split(/[,;:]\s+|\s+[—–]\s+/)
	for (const advicePart of adviceParts) {
		const adviceText = advicePart.replace(/^(?:and\s+)?(?:please\s+)?/i, "").trim()
		if (!ADVICE_START.test(adviceText)) {
			continue
		}
		// never treat a recommendation as evidence for a factual statement
		if (
			/https?:|www\.|\d|[$€£¥]/i.test(adviceText) ||
			PAST_OBSERVATION.test(adviceText) ||
			FACTUAL_ADVICE_TERMS.test(adviceText) ||
			claimsCompleteHistory(adviceText)
		) {
			continue
		}
		// finish an imperative separated from its reason
		const completeAdvice = adviceText[0]?.toUpperCase() + adviceText.slice(1)
		return /[.!?]$/.test(completeAdvice) ? completeAdvice : `${completeAdvice}.`
	}
	return ""
}

// separate present and past clauses without moving a citation to another statement
function toMixedClauses({
	writerAnswer,
	currentFindings,
	isSpokenChatTurn,
	shouldIncludeAdvice,
	citedCurrentPrice,
}: MixedClausesOptions): { verifiedCurrentClauses: string[]; recommendations: Set<string> } {
	const replyClauses = writerAnswer
		.replace(/([:;,—–])\s*\n+\s*/g, "$1 ")
		.split(
			/(?<=[.!?])(?=\s+(?!\s|\[))|(?<=\))(?= [A-Z])|\n+|,? (?:and|but|while) (?=(?:now|today|currently|earlier|previously|I recommend|you should)\b)/i,
		)
	const verifiedCurrentClauses: string[] = []
	const replyRecommendations = new Set<string>()
	// apply the same coverage limit to each part of the answer
	for (const replyClause of replyClauses) {
		const clauseText = replyClause.trim()
		const clauseWords = clauseText.replace(/https?:\/\/\S+/gi, "")
		if (!clauseWords.trim() || claimsCompleteHistory(clauseWords)) {
			continue
		}
		// keep only current statements whose citation supports the whole clause
		const currentAnswerClause =
			!PAST_OBSERVATION.test(clauseWords) &&
			toCurrentClause({ replyClause: clauseText, currentFindings, isSpokenChatTurn })
		if (currentAnswerClause) {
			verifiedCurrentClauses.push(currentAnswerClause)
			continue
		}
		// keep advice separate from the server's account of the past
		const replyRecommendation = shouldIncludeAdvice && toAdviceClause(clauseText, citedCurrentPrice)
		if (replyRecommendation) {
			replyRecommendations.add(replyRecommendation)
		}
	}
	return { verifiedCurrentClauses, recommendations: replyRecommendations }
}

// keep the current answer and safe advice together before listing the earlier records
function toMixedAnswer({ chatQuestion, ...answerEvidence }: MixedAnswerOptions): string {
	const { isSpokenChatTurn } = answerEvidence
	const shouldIncludeAdvice = !isSpokenChatTurn && ADVICE_REQUEST.test(chatQuestion)
	const citedCurrentPrice = toCitedCurrentPrice(answerEvidence)
	const { verifiedCurrentClauses, recommendations: replyRecommendations } = toMixedClauses({
		...answerEvidence,
		shouldIncludeAdvice,
		citedCurrentPrice,
	})
	// recover a cited price even when the writer joined the present and the past
	const citedPriceClause = verifiedCurrentClauses.find((currentAnswerClause) => currentAnswerClause.match(PRICE_AMOUNT))
	const verifiedPriceClause = citedPriceClause || citedCurrentPrice
	if (verifiedPriceClause && !citedPriceClause) {
		verifiedCurrentClauses.unshift(verifiedPriceClause)
	}
	// suggest checking the price when the writer's explanation would repeat an unverified claim
	if (shouldIncludeAdvice && !replyRecommendations.size && verifiedPriceClause) {
		replyRecommendations.add("Before you decide, confirm the price and what it covers with the provider.")
	}
	for (const replyRecommendation of replyRecommendations) {
		verifiedCurrentClauses.push(`Next step — ${replyRecommendation}`)
	}
	// leave room for the spoken coverage limit and one observation
	return isSpokenChatTurn ? (verifiedCurrentClauses[0] ?? "") : verifiedCurrentClauses.join("\n\n")
}

// explain a missing history claim only when it concerns coverage of the record itself
function needsHistoryWarning(replySentence: string, isDirectPriceQuestion: boolean): boolean {
	if (/\b(?:found|retrieved|returned|can see|available here)\b/i.test(replySentence)) {
		return false
	}
	// skip warnings about a single source when the question asks for the current price
	if (
		isDirectPriceQuestion &&
		/\b(?:this topic|findings?|in (?:these|the) records)\b/i.test(replySentence) &&
		!HISTORY_COVERAGE_TERMS.test(replySentence) &&
		!/\b(?:history|always|unchanged|since|never (?:changed|another))\b/i.test(replySentence)
	) {
		return false
	}
	// keep the broad rejection of universal claims separate from the narrower warning
	const coverageStatement = replySentence.replace(/\s+(?:[-+*•]|\d+[.)])\s+/g, " ")
	const wordsWithoutRecords = coverageStatement.replace(/\brecords?\b/gi, "")
	return (
		HISTORY_SUBJECT_TERMS.test(wordsWithoutRecords) ||
		DENIES_OTHER_RECORDS.test(replySentence) ||
		/\b(?:since|always|never|first|timeline|prices?|costs?|rates?)\b/i.test(replySentence) ||
		/\b(?:entire|all|every|full|complete|only|sole|exhaustive) (?:the |our |available )?records?\b/i.test(
			coverageStatement,
		)
	)
}

// Apply this only on ordinary turns. A mixed request still gets a checked history with its coverage limit.
const SUMMARY_OR_PLAN_REQUEST =
	/\b(?:summari[sz]e|summary|recap|roundup|briefing|(?:draft|prepare|outline|propose|create|sketch|build) (?:an? |the |our )?(?:[\w-]+ ){0,3}(?:timeline|plan|schedule|roadmap))\b/i

const LEADING_SOURCE = /^\s*(?:source:\s*(https?:\/\/[^\s<>]+)(?=\s|$)|\[[^\]]*]\((https?:\/\/[^\s)]+)\))/i

// recognize a direct attribution to the preceding answer without retaining the writer's interpretation
const SOURCE_ATTRIBUTION =
	/^\s*(?:that|this)(?:['’]s| is| comes) from (?:(?:an?|the|our|one) )?(?:[\p{L}\p{N}-]+ ){0,4}(?:source|finding|record|article|report|post|note)\s*\(?\s*(?=\[)/iu

// save a preceding sentence's source if the writer put it before an unsupported conclusion
function toLeadingSource(
	replySentence: string,
	{ currentFindings, deliveredTopicMemories, isSpokenChatTurn }: OrdinaryAnswerOptions,
): string {
	const citationMatch = replySentence.replace(SOURCE_ATTRIBUTION, "").match(LEADING_SOURCE)
	const citationUrl = citationMatch?.[1] ?? citationMatch?.[2]
	if (!citationUrl || isSpokenChatTurn) {
		return ""
	}
	// require the exact URL in the evidence supplied for this turn and discard the writer's label
	const isSuppliedSource =
		currentFindings.some((currentFinding) => currentFinding.url === citationUrl) ||
		Array.from(deliveredTopicMemories.values()).some((topicMemory) => topicMemory.citation.url === citationUrl)
	return isSuppliedSource ? ` [Source](${citationUrl})` : ""
}

/**
 * Retains current evidence and advice without repeating the writer's account of history.
 */
export function toOrdinaryAnswer(answerEvidence: OrdinaryAnswerOptions): string {
	const { chatQuestion, isMixedQuestion, priceSubject } = answerEvidence
	if (isMixedQuestion) {
		return toMixedAnswer(answerEvidence)
	}
	// recover a requested current price only from an unambiguous Finding
	const { checkedReplyText, hasOmittedHistory } = checkOrdinarySentences(answerEvidence)
	const checkedAnswer = priceSubject
		? toDirectPriceAnswer({ ...answerEvidence, priceSubject, checkedAnswer: checkedReplyText })
		: checkedReplyText
	// keep a rejected answer separate from any unrelated records in the automatic background
	if (!checkedAnswer && answerEvidence.writerAnswer.trim()) {
		return hasOmittedHistory
			? "I can check only part of the record. Other records may exist."
			: "I couldn’t verify that answer from the available Findings."
	}
	// omit unsolicited background silently when the reader only asked for a summary or a plan
	if (!hasOmittedHistory || SUMMARY_OR_PLAN_REQUEST.test(chatQuestion)) {
		return checkedAnswer
	}
	return `${checkedAnswer}\n\nOther records may exist.`
}

// Compare the displayed day with the record in UTC. Never infer a missing year or parse an ambiguous numeric date.
const observationDayFormats = (["long", "medium"] as const).map(
	(dateStyle) => new Intl.DateTimeFormat("en-US", { dateStyle, timeZone: "UTC" }),
)
function matchesObservationDay(observationDay: string, observedAt: Date): boolean {
	return (
		toUtcDay(observedAt) === observationDay ||
		observationDayFormats.some((dayFormat) => dayFormat.format(observedAt) === observationDay)
	)
}

// check both ends of a date pair even when the writer names the record only once
const OBSERVATION_DAY = String.raw`(\d{4}-\d{2}-\d{2}|[a-z]{3,9} \d{1,2}, \d{4})`
// ignore only balanced emphasis around an entire day when comparing the observation
const FORMATTED_OBSERVATION_DAY = new RegExp(
	String.raw`(?<![\p{L}\d])(\*\*|__|\*|_|\x60)${OBSERVATION_DAY}\1(?![\p{L}\d])`,
	"giu",
)
const RECORD_OBSERVATION = new RegExp(
	String.raw`\b((?:we|I) )(first|last) (?=(?:observed|saw|recorded) (?:this|that|the) record on ${OBSERVATION_DAY}\b(?: and last (?:observed|saw|recorded) it on ${OBSERVATION_DAY}\b)?(?! and last (?:observed|saw|recorded) it on ))`,
	"gi",
)

// distinguish the date we saw one record from its position in the entire history
function toCoverageCheckWords(
	replySentence: string,
	deliveredTopicMemories: ReadonlyMap<string, TopicMemoryMatch>,
): string {
	if (!/\b(?:first|last) (?:observed|saw|recorded)\b/i.test(replySentence)) {
		return replySentence
	}
	// match the citation on this statement, or require a single possible record
	const observationSources: string[] = replySentence.match(/https?:\/\/[^\s)\]<>]+/g) ?? []
	const referencedRecords = Array.from(new Set(deliveredTopicMemories.values())).filter(
		(topicMemory) => observationSources.length === 0 || observationSources.includes(topicMemory.citation.url),
	)
	const referencedRecord = referencedRecords[0]
	if (!referencedRecord || referencedRecords.length !== 1 || observationSources.length > 1) {
		return replySentence
	}
	// check the plain date against its source and leave the displayed Markdown intact
	const observationWords = replySentence.replace(FORMATTED_OBSERVATION_DAY, "$2")
	return observationWords.replace(
		RECORD_OBSERVATION,
		(
			observationPrefix,
			observationSubject: string,
			observationOrder: string,
			observationDay: string,
			lastObservationDay?: string,
		) => {
			// keep unverified dates under the full history check
			const isFirstObservation = observationOrder.toLowerCase() === "first"
			const observedAt = isFirstObservation ? referencedRecord.firstSeenAt : referencedRecord.lastSeenAt
			if (
				lastObservationDay &&
				(!isFirstObservation || !matchesObservationDay(lastObservationDay, referencedRecord.lastSeenAt))
			) {
				return observationPrefix
			}
			// exclude only the verified qualifier and check every other claim in the sentence
			return matchesObservationDay(observationDay, observedAt) ? observationSubject : observationPrefix
		},
	)
}

function checkOrdinarySentences(answerEvidence: OrdinaryAnswerOptions): {
	checkedReplyText: string
	hasOmittedHistory: boolean
} {
	// preserve the original Markdown when no sentence needs a limit
	const checkedSentences: string[] = []
	let hasOmittedHistory = false
	let shouldDropCitation = false
	for (const replySentence of answerEvidence.writerAnswer.split(SENTENCE_BREAK)) {
		const followsKeptSentence = !shouldDropCitation && checkedSentences.length > 0
		const sentenceText = shouldDropCitation ? replySentence.replace(LEADING_SOURCE, "") : replySentence
		shouldDropCitation = false
		// omit a conclusion or an unverified dated price before it reaches the reader
		const hasCompleteHistoryClaim = claimsCompleteHistory(
			toCoverageCheckWords(sentenceText, answerEvidence.deliveredTopicMemories),
		)
		if (hasCompleteHistoryClaim || describesPastPrice(sentenceText)) {
			// keep a trusted trailing reference to the last retained sentence
			if (followsKeptSentence) {
				checkedSentences.push(toLeadingSource(sentenceText, answerEvidence))
			}
			hasOmittedHistory ||= hasCompleteHistoryClaim && needsHistoryWarning(sentenceText, !!answerEvidence.priceSubject)
			// remove the unsupported statement and its separate citation together
			shouldDropCitation = true
			continue
		}
		// keep a supported current price when the writer misquotes a matching older amount
		const correctedPrice = correctQuotedPrice(sentenceText, answerEvidence)
		if (correctedPrice) {
			checkedSentences.push(correctedPrice)
			shouldDropCitation = true
		} else {
			// preserve unrelated links and ordinary planning language
			checkedSentences.push(checkedSentenceText(sentenceText))
		}
	}
	return { checkedReplyText: checkedSentences.join("").trim(), hasOmittedHistory }
}

function checkedSentenceText(replySentence: string): string {
	return replySentence.match(PRICE_AMOUNT) ? toCheckedCitationLabel(replySentence) : replySentence
}

// leave future budgets and ordinary planning dates alone
function describesPastPrice(replySentence: string): boolean {
	const priceWords = replySentence.replace(/https?:\/\/\S+/gi, "").replace(PRICE_AMOUNT, "<amount>")
	if (!priceWords.includes("<amount>")) {
		return false
	}
	// require an earlier charge or a movement in price, never a past approval of a future budget
	if (
		/\b(?:(?:used to (?:be|cost)|was|were|rose to|fell to|changed from|increased from|decreased from|went (?:up|down) to|charged|paid) (?:only |about |at )?<amount>|(?:earlier|previous(?:ly)?|formerly|originally|once|old) (?:\w+ ){0,3}(?:price|rates?|costs?|charge|fee|listed)|(?:earlier|previous|formerly|originally) (?:\w+ ){0,2}<amount>)/i.test(
			priceWords,
		)
	) {
		return true
	}
	// require a past period tied to a price, excluding four-digit amounts
	return (
		/\b(?:prices?|costs?|charged|paid|rates?|fees?|per)\b/i.test(priceWords) &&
		[...priceWords.matchAll(/\b(?:in|during|until|before|as of) ((?:19|20)\d\d)\b/gi)].some(
			([, priceYear]) => Number(priceYear) < new Date().getUTCFullYear(),
		)
	)
}

// require one unambiguous source with the same subject, units and qualifications
function correctQuotedPrice(
	replySentence: string,
	{ currentFindings, isSpokenChatTurn }: CurrentAnswerEvidence,
): string | undefined {
	const quotedPrices = replySentence.match(PRICE_AMOUNT)
	if (quotedPrices?.length !== 1 || !quotedPrices[0]) {
		return
	}
	const quotedPrice = quotedPrices[0]
	const priceClaim = toCurrentWording(replySentence.replace(/\[[^\]]*]\(https?:\/\/[^)]+\)/g, ""))
	// compare the complete claim, never an amount alone
	const matchingPrices = currentFindings.flatMap(
		({ url: findingUrl, findingId, text: findingText, title: findingTitle }) => {
			const priceStatement = toCurrentPriceStatement({ text: findingText, title: findingTitle })
			const findingPrice = priceStatement?.match(PRICE_AMOUNT)?.[0]
			if (!priceStatement || !findingPrice) {
				return []
			}
			// require the rest of the claim to match the source as well
			const correctedClaim = priceClaim.replace(quotedPrice, () => findingPrice)
			if (
				!supportsTopicMemory(correctedClaim, {
					url: findingUrl,
					findingId,
					title: null,
					snippet: toCurrentWording(priceStatement),
				})
			) {
				return []
			}
			return [{ priceStatement, findingPrice, findingUrl }]
		},
	)
	// avoid resolving a dispute between Findings on the reader's behalf
	const matchedPrice = matchingPrices[0]
	if (!matchedPrice || matchingPrices.length !== 1 || matchedPrice.findingPrice === quotedPrice) {
		return
	}
	// preserve the Finding’s exact words and omit links in speech
	const correctedPriceText = isSpokenChatTurn
		? matchedPrice.priceStatement
		: toCitedObservation({ claimText: matchedPrice.priceStatement, findingUrl: matchedPrice.findingUrl })
	return (replySentence.match(/^\s*/)?.[0] ?? "") + correctedPriceText
}

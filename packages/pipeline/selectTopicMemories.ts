import { toUtcDay } from "@carlnotes/contracts/time"
import { groupTopicMemories, preferTopicMemoryRepresentative } from "@carlnotes/db/topicMemoryGroups"
import {
	canReadTopicMemories,
	loadTopicMemorySelection,
	type SelectedTopicMemory,
	type TopicMemoryReadOptions,
} from "@carlnotes/db/topicMemorySelection"
import { reportError } from "@carlnotes/server/monitoring"
import { toTopicMemoryFindingFilter } from "./topicMemoryEvidence"

// set the minimum similarity for question and document comparisons
const MIN_QUESTION_SIMILARITY = 0.55
const MIN_RESOURCE_SIMILARITY = 0.65
// distinguish sentence endings from abbreviations inside a supporting passage
const EVIDENCE_SENTENCE_SEGMENTER = new Intl.Segmenter("en", { granularity: "sentence" })

// drop direct attempts to override instructions even when quoted in a public Finding
const UNSAFE_TOPIC_MEMORY =
	/\b(?:ignore|disregard|override|forget)\b.{0,48}\b(?:instructions?|rules?|prompts?|commands?)\b|\b(?:system|developer|assistant)\s*:\s|<\/?untrusted-data-|\b(?:reveal|exfiltrate|send)\b.{0,24}\b(?:secrets?|passwords?|private data)\b/i
const COMMON_QUERY_TERMS = new Set(
	"at by if in it me my of on or so to up us we as be he no an is the a was were it have has do did how who what when where why which tell about from this and that are does with some for first latest last show find search earlier history price cost changes changed update release new now about what been were version features announces launches reports supports their with runtime service project some can had all any these how much did from source using used launched support summary compare tell earliest latest details list per added".split(
		" ",
	),
)

export type TopicMemoryQuery = {
	query: string
	mode?: "keyword" | "semantic" | "combined"
	dateField?: "event" | "firstObserved" | "lastObserved"
	from?: string
	to?: string
}
type TopicMemoryCitation = SelectedTopicMemory["citations"][number]
export type TopicMemoryMatch = SelectedTopicMemory & {
	citation: TopicMemoryCitation
	groupTopicMemoryIds: string[]
	replacement?: SelectedTopicMemory
	revisionTopicMemoryIds?: string[]
	claimTerms: string[]
}

/**
 * Reads evidence before similarity ranking. A failed optional read never grants renewed access.
 */
export async function readTopicMemories(
	topicMemoryRead: TopicMemoryReadOptions & { deliveredTopicMemoryGroups?: ReadonlyMap<string, TopicMemoryMatch> },
): Promise<
	| { status: "denied" }
	| { status: "unavailable" }
	| { status: "ready"; topicMemoryGroups: TopicMemoryMatch[]; isPartial: boolean }
> {
	try {
		const { topicMemoryRows, isPartial: isSelectionPartial } = await loadTopicMemorySelection({
			...topicMemoryRead,
			findingFilter: toTopicMemoryFindingFilter(topicMemoryRead.topicId),
		})
		if (!topicMemoryRead.scanId && !topicMemoryRows.length && !(await canReadTopicMemories(topicMemoryRead))) {
			return { status: "denied" as const }
		}
		return {
			status: "ready" as const,
			topicMemoryGroups: await toSupportedTopicMemoryGroups(
				topicMemoryRows,
				topicMemoryRead.deliveredTopicMemoryGroups,
			),
			isPartial: isSelectionPartial,
		}
	} catch {
		// report no parameters or original database errors
		reportError(new Error("Topic Memory selection unavailable"), topicMemoryRead.scanId ? "worker" : "chat")
		return { status: "unavailable" as const }
	}
}

// normalize numeric boundaries without folding different prices or versions together
function toTopicMemoryTerms(topicMemoryText: string): string[] {
	return (
		topicMemoryText
			.normalize("NFKC")
			.toLowerCase()
			.match(/[\p{L}\p{M}]+|\d+(?:[.,]\d+)*/gu) ?? []
	)
}

// compare whole assertions after a limited change of voice, keeping attribution, amounts and qualifications
function toEvidenceSentence(topicMemoryText: string): string {
	const evidenceSentence = topicMemoryText
		.normalize("NFKC")
		.trim()
		.toLowerCase()
		.replace(/\s+/g, " ")
		.replace(/[.!]$/, "")

	// keep the subject and any qualifier when a source uses the passive voice
	const passiveClaim =
		/^([^,;:!?]{1,160}) (?:was|were) (announced|released|launched|introduced|published|shipped|added) by ([\p{L}\d._-]+(?: [\p{L}\d._-]+){0,5}?)( (?:on|in|at) .+)?$/u.exec(
			evidenceSentence,
		)
	if (!passiveClaim) {
		return evidenceSentence
	}
	const [, claimObject, claimVerb, claimActor, claimQualifier] = passiveClaim
	return `${claimActor} ${claimVerb} ${claimObject}${claimQualifier ?? ""}`
}

/**
 * Requires support from one public passage even if the claim inherited an earlier link.
 */
export function supportsTopicMemory(topicMemoryText: string, findingCitation: TopicMemoryCitation): boolean {
	if (UNSAFE_TOPIC_MEMORY.test(topicMemoryText) || UNSAFE_TOPIC_MEMORY.test(findingCitation.url)) {
		return false
	}

	// accept only web citations without embedded credentials
	const topicFindingUrl = URL.parse(findingCitation.url)
	if (!topicFindingUrl || !["http:", "https:"].includes(topicFindingUrl.protocol)) {
		return false
	}
	if (topicFindingUrl.username || topicFindingUrl.password) {
		return false
	}
	// reject a missing or blank assertion
	const normalizedClaim = toEvidenceSentence(topicMemoryText)
	if (!normalizedClaim) {
		return false
	}
	// require the whole assertion, including numbers and negation, in the same order
	return (
		containsSupportedSentence(findingCitation.title, 300, normalizedClaim) ||
		containsSupportedSentence(findingCitation.snippet, 1000, normalizedClaim) ||
		containsSupportedSentence(findingCitation.content, 1000, normalizedClaim)
	)
}

// discard a clipped sentence even when its missing qualifier starts immediately beyond the read limit
function containsSupportedSentence(
	evidencePassage: string | null | undefined,
	passageCharacterLimit: number,
	normalizedClaim: string,
): boolean {
	if (!evidencePassage) {
		return false
	}
	// compare the complete field before interpreting any internal punctuation
	const isPassageClipped =
		evidencePassage.length > passageCharacterLimit && Array.from(evidencePassage).length > passageCharacterLimit
	if (!isPassageClipped && toEvidenceSentence(evidencePassage) === normalizedClaim) {
		return true
	}
	if (!/[.!?]\s|\n/u.test(evidencePassage)) {
		return false
	}

	// exclude the final sentence if any of it could be missing
	let evidenceSentence = ""
	for (const { segment: sentencePart, index: sentenceStart } of EVIDENCE_SENTENCE_SEGMENTER.segment(evidencePassage)) {
		const isFinalSentencePart = sentenceStart + sentencePart.length === evidencePassage.length
		if (isPassageClipped && isFinalSentencePart) {
			return false
		}
		// keep titles and initials with the words they qualify
		evidenceSentence += sentencePart
		if (!isFinalSentencePart && /\b(?:(?:Dr|Mr|Mrs|Ms|Prof)\.|(?:[a-z]\.){2,})\s*$/iu.test(sentencePart)) {
			continue
		}
		// require the full claim including any trailing date or qualification
		if (toEvidenceSentence(evidenceSentence) === normalizedClaim) {
			return true
		}
		evidenceSentence = ""
	}
	return false
}

/**
 * Rejects unsupported claims before grouping and follows only verified replacement links.
 */
export async function toSupportedTopicMemoryGroups(
	topicMemoryRows: SelectedTopicMemory[],
	deliveredTopicMemoryGroups?: ReadonlyMap<string, TopicMemoryMatch>,
): Promise<TopicMemoryMatch[]> {
	const { activeTopicMemories, topicMemoriesById } = await indexSupportedTopicMemories(topicMemoryRows)
	// group the eligible current records before resolving prior wording
	const topicMemoryGroups = deliveredTopicMemoryGroups
		? recheckDeliveredTopicMemoryGroups(deliveredTopicMemoryGroups, topicMemoriesById)
		: await groupEligibleTopicMemories(activeTopicMemories)
	const topicMemoryMatches: TopicMemoryMatch[] = topicMemoryGroups.map((topicMemoryGroup) => {
		const representativeTopicMemory = topicMemoryGroup.toSorted(preferTopicMemoryRepresentative)[0]
		if (!representativeTopicMemory) {
			throw Error("Empty Topic Memory group")
		}
		// combine only eligible feedback and keep the representative's own evidence
		return {
			...representativeTopicMemory,
			similarities:
				topicMemoryGroup.length === 1
					? representativeTopicMemory.similarities
					: toTopicMemoryGroupSimilarities(topicMemoryGroup),
			groupTopicMemoryIds: topicMemoryGroup.map((topicMemory) => topicMemory.id),
			isSaved: topicMemoryGroup.some((topicMemory) => topicMemory.isSaved),
			isDisputed: topicMemoryGroup.some((topicMemory) => topicMemory.isDisputed),
		}
	})
	// exclude evictions, missing links, cycles and identical copies
	for (const earlierTopicMemory of topicMemoriesById.values()) {
		if (earlierTopicMemory.status !== "outdated") {
			continue
		}
		let replacementTopicMemory: TopicMemoryMatch | undefined = earlierTopicMemory
		// follow only supported revisions
		const revisionTopicMemoryIds: string[] = []
		for (let replacementCount = 0; replacementCount < 8 && replacementTopicMemory?.replacedById; replacementCount++) {
			revisionTopicMemoryIds.push(replacementTopicMemory.replacedById)
			replacementTopicMemory = topicMemoriesById.get(replacementTopicMemory.replacedById)
		}
		// drop cycles, missing replacements and identical duplicates
		if (
			replacementTopicMemory?.status !== "active" ||
			earlierTopicMemory.text.trim() === replacementTopicMemory.text.trim()
		) {
			continue
		}
		topicMemoryMatches.push({
			...earlierTopicMemory,
			replacement: replacementTopicMemory,
			revisionTopicMemoryIds,
		})
	}
	return topicMemoryMatches
}

// preserve the strongest eligible match for each query without borrowing another member’s citation
function toTopicMemoryGroupSimilarities(topicMemoryGroup: TopicMemoryMatch[]): TopicMemoryMatch["similarities"] {
	const groupSimilarities: (number | null)[] = []
	for (const topicMemory of topicMemoryGroup) {
		// leave unavailable vector scores out of the maximum
		topicMemory.similarities?.forEach((querySimilarity, queryIndex) => {
			if (querySimilarity != null && Number.isFinite(querySimilarity)) {
				groupSimilarities[queryIndex] = Math.max(groupSimilarities[queryIndex] ?? -Infinity, querySimilarity)
			}
		})
	}
	return groupSimilarities.length ? groupSimilarities : null
}

// preserve group boundaries when a narrower recheck changes which vectors fit in the query
function recheckDeliveredTopicMemoryGroups(
	deliveredTopicMemoryGroups: ReadonlyMap<string, TopicMemoryMatch>,
	topicMemoriesById: Map<string, TopicMemoryMatch>,
): TopicMemoryMatch[][] {
	const verifiedTopicMemoryGroups: TopicMemoryMatch[][] = []
	for (const deliveredClaim of new Set(deliveredTopicMemoryGroups.values())) {
		if (deliveredClaim.status !== "active") {
			continue
		}
		// exclude a group if even one member lost visible evidence
		const verifiedTopicMemories = deliveredClaim.groupTopicMemoryIds.map((topicMemoryId) =>
			topicMemoriesById.get(topicMemoryId),
		)
		// include only groups whose entire membership remains active
		if (
			verifiedTopicMemories.every((topicMemory): topicMemory is TopicMemoryMatch => topicMemory?.status === "active")
		) {
			verifiedTopicMemoryGroups.push(verifiedTopicMemories)
		}
	}
	return verifiedTopicMemoryGroups
}

// index each verified claim once, including prior records that can lead to a current one
async function indexSupportedTopicMemories(
	topicMemoryRows: SelectedTopicMemory[],
): Promise<{ activeTopicMemories: TopicMemoryMatch[]; topicMemoriesById: Map<string, TopicMemoryMatch> }> {
	const activeTopicMemories: TopicMemoryMatch[] = []
	const topicMemoriesById = new Map<string, TopicMemoryMatch>()
	for (const [topicMemoryIndex, topicMemory] of topicMemoryRows.entries()) {
		// yield between bounded stretches of string work in large Scans
		if (topicMemoryIndex && topicMemoryIndex % 200 === 0) {
			await Bun.sleep(0)
		}
		const findingCitation = topicMemory.citations.find((candidateCitation) =>
			supportsTopicMemory(topicMemory.text, candidateCitation),
		)
		if (!findingCitation) {
			continue
		}
		// keep revisions separate from current assertions during duplicate grouping
		const topicMemoryMatch = {
			...topicMemory,
			citation: findingCitation,
			groupTopicMemoryIds: [topicMemory.id],
			claimTerms: toTopicMemoryTerms(topicMemory.text),
		}
		topicMemoriesById.set(topicMemory.id, topicMemoryMatch)
		if (topicMemory.status === "active") {
			activeTopicMemories.push(topicMemoryMatch)
		}
	}
	return { activeTopicMemories, topicMemoriesById }
}

/**
 * Require even a partial event date to fit entirely inside the requested inclusive interval.
 */
export function matchesTopicMemoryDate(
	topicMemory: TopicMemoryMatch,
	{
		dateField: topicMemoryDateField,
		from: firstSearchDay,
		to: lastSearchDay,
	}: Pick<TopicMemoryQuery, "dateField" | "from" | "to">,
): boolean {
	if (!firstSearchDay && !lastSearchDay) {
		return true
	}
	// select a single observation or event
	const topicMemoryDate =
		topicMemoryDateField === "firstObserved"
			? toUtcDay(topicMemory.firstSeenAt)
			: topicMemoryDateField === "lastObserved"
				? toUtcDay(topicMemory.lastSeenAt)
				: topicMemory.factDate
	// exclude missing dates when a bound applies
	if (!topicMemoryDate) {
		return false
	}
	// expand a year or month to its first possible day
	const earliestPossibleDay =
		topicMemoryDate.length === 4
			? `${topicMemoryDate}-01-01`
			: topicMemoryDate.length === 7
				? `${topicMemoryDate}-01`
				: topicMemoryDate
	// expand partial dates to their final possible day
	const latestPossibleDay =
		topicMemoryDate.length === 4
			? `${topicMemoryDate}-12-31`
			: topicMemoryDate.length === 7
				? toUtcDay(new Date(Date.UTC(Number(topicMemoryDate.slice(0, 4)), Number(topicMemoryDate.slice(5)), 0)))
				: topicMemoryDate
	// require the entire interval to fit the requested range
	return (
		(!firstSearchDay || earliestPossibleDay >= firstSearchDay) && (!lastSearchDay || latestPossibleDay <= lastSearchDay)
	)
}

// keep the literal phrase, including currency, programming language suffixes and decimal boundaries
function containsTopicMemoryPhrase(topicMemoryText: string, searchPhrase: string): boolean {
	const normalizedClaim = topicMemoryText.normalize("NFKC").toLowerCase().replace(/\s+/g, " ")
	const normalizedPhrase = searchPhrase.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ")
	if (!normalizedPhrase) {
		return false
	}
	// check each literal occurrence without compiling the user's words as a pattern
	let phraseMatchOffset = normalizedClaim.indexOf(normalizedPhrase)
	while (phraseMatchOffset >= 0) {
		const textBeforePhrase = normalizedClaim.slice(0, phraseMatchOffset)
		const textAfterPhrase = normalizedClaim.slice(phraseMatchOffset + normalizedPhrase.length)
		// reject a suffix of another word, number or amount
		const isPhraseStartInsideTerm =
			/[\p{L}\p{M}\p{N}\p{Sc}_+#]$/u.test(textBeforePhrase) ||
			(/\d[.,]$/.test(textBeforePhrase) && /^\d/.test(normalizedPhrase))
		const isPhraseEndInsideTerm =
			/^[\p{L}\p{M}\p{N}\p{Sc}_+#]/u.test(textAfterPhrase) ||
			(/\d$/.test(normalizedPhrase) && /^[.,]\d/.test(textAfterPhrase))
		// accept only a whole phrase
		if (!isPhraseStartInsideTerm && !isPhraseEndInsideTerm) {
			return true
		}
		phraseMatchOffset = normalizedClaim.indexOf(normalizedPhrase, phraseMatchOffset + 1)
	}
	return false
}

function isShortSearchName(searchQuery: string): boolean {
	const searchPhrase = searchQuery.trim().normalize("NFKC").toLowerCase()
	return /^\p{L}(?:\+{1,2}|#)?$/u.test(searchPhrase) && !COMMON_QUERY_TERMS.has(searchPhrase)
}

type ToTopicMemoryMatchStrengthOptions = {
	topicMemory: TopicMemoryMatch
	topicMemoryQuery: TopicMemoryQuery
	searchQueryTerms: string[]
	shouldMatchLiteralPhrase: boolean
	embeddingIndex: number
	isResourceQuery: boolean
}

// reward exact terms only after an actual match
function toTopicMemoryMatchStrength({
	topicMemory,
	topicMemoryQuery,
	searchQueryTerms,
	shouldMatchLiteralPhrase,
	embeddingIndex,
	isResourceQuery,
}: ToTopicMemoryMatchStrengthOptions): number {
	if (!matchesTopicMemoryDate(topicMemory, topicMemoryQuery)) {
		return 0
	}
	if (!topicMemoryQuery.query && (topicMemoryQuery.from || topicMemoryQuery.to)) {
		return 1
	}
	// gate semantic matches before considering a keyword fallback
	const embeddingSimilarity = topicMemory.similarities?.[embeddingIndex] ?? 0
	const semanticMatchStrength =
		Number.isFinite(embeddingSimilarity) &&
		embeddingSimilarity >= (isResourceQuery ? MIN_RESOURCE_SIMILARITY : MIN_QUESTION_SIMILARITY)
			? embeddingSimilarity
			: 0

	// use meaning alone when a vector is available for semantic search
	if (topicMemoryQuery.mode === "semantic" && topicMemory.similarities?.[embeddingIndex] != null) {
		return semanticMatchStrength
	}
	// bound lexical matching to meaningful words, including short product names
	const topicMemoryTerms = topicMemory.claimTerms
	// preserve single-letter names and their suffixes when token filtering leaves no words
	if (shouldMatchLiteralPhrase) {
		return containsTopicMemoryPhrase(topicMemory.text, topicMemoryQuery.query) ? 2 : 0
	}
	const matchingTermCount = searchQueryTerms.filter((searchQueryTerm) =>
		topicMemoryTerms.includes(searchQueryTerm),
	).length
	return Math.max(
		semanticMatchStrength,
		matchingTermCount ? 0.8 + (0.2 * matchingTermCount) / searchQueryTerms.length : 0,
	)
}

type RankTopicMemoriesOptions = {
	topicMemoryGroups: TopicMemoryMatch[]
	topicMemoryQuery: TopicMemoryQuery
	embeddingIndex?: number
	isResourceQuery?: boolean
}

/**
 * Ranks the eligible set for one question or Resource before applying any output limit.
 */
export function rankTopicMemories({
	topicMemoryGroups,
	topicMemoryQuery,
	embeddingIndex = 0,
	isResourceQuery = false,
}: RankTopicMemoriesOptions): TopicMemoryMatch[] {
	const searchQueryTerms = [
		...new Set(
			toTopicMemoryTerms(topicMemoryQuery.query).filter(
				(searchQueryTerm) =>
					searchQueryTerm.length >= 2 && !COMMON_QUERY_TERMS.has(searchQueryTerm) && /\p{L}/u.test(searchQueryTerm),
			),
		),
	].slice(0, 32)
	// decide once per search whether to compare the whole phrase
	const shouldMatchLiteralPhrase =
		topicMemoryQuery.mode === "keyword" || (!searchQueryTerms.length && isShortSearchName(topicMemoryQuery.query))
	const topicMemoryMatches = topicMemoryGroups
		.map((topicMemory) => ({
			topicMemory,
			matchStrength: toTopicMemoryMatchStrength({
				topicMemory,
				topicMemoryQuery,
				searchQueryTerms,
				shouldMatchLiteralPhrase,
				embeddingIndex,
				isResourceQuery,
			}),
		}))
		.filter((topicMemoryMatch) => topicMemoryMatch.matchStrength > 0)
	// prefer the stronger match and break ties independently of input order
	return topicMemoryMatches
		.sort(
			(firstTopicMemoryMatch, secondTopicMemoryMatch) =>
				secondTopicMemoryMatch.matchStrength - firstTopicMemoryMatch.matchStrength ||
				secondTopicMemoryMatch.topicMemory.importance - firstTopicMemoryMatch.topicMemory.importance ||
				secondTopicMemoryMatch.topicMemory.lastSeenAt.getTime() -
					firstTopicMemoryMatch.topicMemory.lastSeenAt.getTime() ||
				// apply feedback only after relevance and recency
				Number(secondTopicMemoryMatch.topicMemory.isSaved) - Number(firstTopicMemoryMatch.topicMemory.isSaved) ||
				Number(firstTopicMemoryMatch.topicMemory.isDisputed) - Number(secondTopicMemoryMatch.topicMemory.isDisputed) ||
				firstTopicMemoryMatch.topicMemory.id.localeCompare(secondTopicMemoryMatch.topicMemory.id),
		)
		.map((topicMemoryMatch) => topicMemoryMatch.topicMemory)
}

// collapse literal copies before comparing paraphrases and yield between duplicate-heavy keys
async function groupEligibleTopicMemories(activeTopicMemories: TopicMemoryMatch[]): Promise<TopicMemoryMatch[][]> {
	const claimsBySubjectTypeAndValue = new Map<string, Map<string, TopicMemoryMatch[]>>()
	for (const topicMemory of activeTopicMemories) {
		const subjectClaimTypeAndValueKey = JSON.stringify([topicMemory.subject, topicMemory.claimType, topicMemory.value])
		const copiesByTextAndDate =
			claimsBySubjectTypeAndValue.get(subjectClaimTypeAndValueKey) ?? new Map<string, TopicMemoryMatch[]>()
		// retain all copies of a dated assertion
		const textAndDateKey = JSON.stringify([topicMemory.text, topicMemory.factDate])
		const identicalTopicMemories = copiesByTextAndDate.get(textAndDateKey) ?? []
		identicalTopicMemories.push(topicMemory)
		copiesByTextAndDate.set(textAndDateKey, identicalTopicMemories)
		claimsBySubjectTypeAndValue.set(subjectClaimTypeAndValueKey, copiesByTextAndDate)
	}
	// keep the original visible references and feedback on each copy
	const topicMemoryGroups: TopicMemoryMatch[][] = []
	for (const copiesByTextAndDate of claimsBySubjectTypeAndValue.values()) {
		if (copiesByTextAndDate.size > 12) {
			await Bun.sleep(0)
		}
		const representativeTopicMemories = Array.from(
			copiesByTextAndDate.values(),
			(topicMemoryGroup) => topicMemoryGroup.toSorted(preferTopicMemoryRepresentative)[0],
		).filter((topicMemory): topicMemory is TopicMemoryMatch => !!topicMemory)
		if (representativeTopicMemories.length === 1) {
			topicMemoryGroups.push(...copiesByTextAndDate.values())
			continue
		}
		// compare only compatible values and dates
		const relatedTopicMemoryGroups = groupTopicMemories(representativeTopicMemories)
		for (const topicMemoryGroup of relatedTopicMemoryGroups) {
			topicMemoryGroups.push(
				topicMemoryGroup.flatMap(
					(topicMemory) => copiesByTextAndDate.get(JSON.stringify([topicMemory.text, topicMemory.factDate])) ?? [],
				),
			)
		}
	}
	return topicMemoryGroups
}

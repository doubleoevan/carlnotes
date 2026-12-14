// a Topic Post's moderation: the texts a reader sees in its body, and the classification of a title and those texts
import { toHtmlText } from "@carlnotes/contracts/text"
import { MODERATION_TEXT_MAX_CHARS } from "@carlnotes/models/moderation"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportError } from "@carlnotes/server/monitoring"
import { toObjectionableCategory } from "../moderation"

// the end of each block in a body's html, where one paragraph's text stops
const BLOCK_END_PATTERN = /<\/(?:p|h[1-6]|li|blockquote|codeblock)>|<br\s*\/?>/i

// an image's alt text in the sanitized html, which always quotes it with double quotes
const ALT_TEXT_PATTERN = /\salt="([^"]*)"/g

/**
 * Returns the texts a reader sees in a Topic Post's body: each paragraph's text, and each image's alt text after the
 * paragraph it sits in.
 */
export function toTopicPostModerationTexts(html: string): string[] {
	return html
		.split(BLOCK_END_PATTERN)
		.flatMap((blockHtml) => [
			toHtmlText(blockHtml),
			...[...blockHtml.matchAll(ALT_TEXT_PATTERN)].map(([, altText = ""]) => toHtmlText(altText)),
		])
		.filter(Boolean)
}

// how many pieces are classified at once
const MODERATION_PIECE_CONCURRENCY = 4

/**
 * Returns the category that a Topic Post's texts violate, or null. The texts are joined and classified in pieces of
 * the classification's limit, a few at once and started in order, up to the earliest violation.
 */
export async function toObjectionableTopicPostCategory(
	texts: string[],
	topicPostId: string,
): ReturnType<typeof toObjectionableCategory> {
	// the joined text's piece offsets, in document order
	const text = texts.join("\n\n")
	const pieceOffsets = Array.from(
		{ length: Math.ceil(text.length / MODERATION_TEXT_MAX_CHARS) },
		(_, pieceIndex) => pieceIndex * MODERATION_TEXT_MAX_CHARS,
	)

	// each free slot starts the next piece, and once a piece violates or fails no later piece starts
	let isDecided = false
	const pieceOutcomes = await runWithConcurrency(pieceOffsets, MODERATION_PIECE_CONCURRENCY, async (pieceOffset) => {
		if (isDecided) {
			return null
		}

		// classify the piece, keeping a failure as its outcome so the pieces still running can settle
		const [pieceOutcome] = await Promise.allSettled([
			toObjectionableCategory({
				text: text.slice(pieceOffset, pieceOffset + MODERATION_TEXT_MAX_CHARS),
				textKind: "a public post about a topic",
				subjectKind: "topicPost",
				subjectId: topicPostId,
			}),
		])
		isDecided ||= pieceOutcome.status === "rejected" || Boolean(pieceOutcome.value)
		return pieceOutcome
	})

	// decide in document order after every started piece settles, and report the failures that do not decide
	const decidingPieceOutcome = pieceOutcomes.find(
		(pieceOutcome) => pieceOutcome && (pieceOutcome.status === "rejected" || pieceOutcome.value),
	)
	for (const pieceOutcome of pieceOutcomes) {
		if (pieceOutcome?.status === "rejected" && pieceOutcome !== decidingPieceOutcome) {
			reportError(pieceOutcome.reason, "api-route", { topicPostId })
		}
	}

	// a deciding failure is thrown, and a deciding violation is returned
	if (decidingPieceOutcome?.status === "rejected") {
		throw decidingPieceOutcome.reason
	}
	return decidingPieceOutcome?.value ?? null
}

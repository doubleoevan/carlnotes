// Preserve completed sender reviews only while their page is unfinished.
import { decryptPrivateText, encryptPrivateText } from "@carlnotes/server/privateText"
import { and, eq, sql } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { type PersonalSourcesContextVersion, readyContextFilter } from "./personalSourcesContext"
import { topicPersonalSourceContexts as contexts, personalSourceScores } from "./schema/personalSources"
import { topics } from "./schema/topics"
import { toPersonalSourcesTopicFilter } from "./topicPermissions"

export type PersonalSourceScoreKey = PersonalSourcesContextVersion & { resourceId: string; inputHash: string }

// Read only the encrypted output for this exact review input.
export async function loadPersonalSourceScore({
	topicId,
	resourceId,
	userId,
	revision,
	inputHash,
}: PersonalSourceScoreKey): Promise<unknown> {
	const scores = personalSourceScores
	const [row] = await db
		.select({ encrypted: scores.encryptedScore })
		.from(scores)
		.where(
			and(
				eq(scores.topicId, topicId),
				eq(scores.resourceId, resourceId),
				eq(scores.userId, userId),
				eq(scores.revision, revision),
				eq(scores.inputHash, inputHash),
			),
		)
	if (!row) {
		return null
	}
	// Verify that the sealed result belongs to this sender and input.
	const plaintext = decryptPrivateText(row.encrypted)
	if (!plaintext) {
		throw new Error("Unreadable private score")
	}
	// Reject a ciphertext copied from another score.
	const saved = JSON.parse(plaintext)
	if (saved.inputHash !== inputHash) {
		throw new Error("Mismatched private score")
	}
	return saved.output
}

// Hold the current sender row through the write so a concurrent revision change always clears it.
export async function savePersonalSourceScore(
	{ topicId, resourceId, userId, revision, inputHash }: PersonalSourceScoreKey,
	output: unknown,
): Promise<boolean> {
	const encrypted = encryptPrivateText(JSON.stringify({ inputHash, output }))
	const currentScore = sql`select ${contexts.topicId},${resourceId},${contexts.userId},${contexts.revision},${inputHash},${encrypted}
 from ${contexts} join ${topics} on ${topics.id}=${contexts.topicId}
 where ${contexts.topicId}=${topicId} and ${contexts.userId}=${userId} and ${contexts.revision}=${revision}
 and ${readyContextFilter} and ${toPersonalSourcesTopicFilter(contexts.userId)}
 for share of ${contexts}`
	// Replace only this sender's unfinished result.
	const result =
		await db.execute(sql`insert into ${personalSourceScores} (topic_id,resource_id,user_id,revision,input_hash,encrypted_score) ${currentScore}
 on conflict (topic_id,resource_id,user_id) do update set revision=excluded.revision,input_hash=excluded.input_hash,encrypted_score=excluded.encrypted_score returning 1`)
	return result.rows.length === 1
}

// Remove every sender's temporary score once a Finding or a rejection settles this page.
export async function discardPersonalSourceScores(
	topicId: string,
	resourceId: string,
	transaction: DbHandle = db,
): Promise<void> {
	await transaction
		.delete(personalSourceScores)
		.where(and(eq(personalSourceScores.topicId, topicId), eq(personalSourceScores.resourceId, resourceId)))
}

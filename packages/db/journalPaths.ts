import { toAuthSecretSignature } from "@carlnotes/server/hmac"
import { and, gt, isNull, ne, or, sql } from "drizzle-orm"
import { db } from "./index"
import { repositoryTakeaways as facts } from "./schema/inspectionFieldNotes"

function signJournalValue(value: string) {
	return toAuthSecretSignature({
		value: `journal-path:${value}`,
		purpose: "repository Journal paths",
		encoding: "base64url",
	})
}

// Distinguish an old signing key without exposing any repository path.
function journalKeyPrefix() {
	return Bun.env.BETTER_AUTH_SECRET ? signJournalValue("key").slice(0, 16) + ":" : null
}

export function journalPathSignature(pool: string, path: string) {
	const prefix = journalKeyPrefix()
	return prefix ? prefix + signJournalValue(JSON.stringify([pool, path])) : null
}

function needsSignature(prefix: string) {
	return or(isNull(facts.pathSignature), sql`not starts_with(${facts.pathSignature},${prefix})`)
}

export function journalPathFilter(pool: string, paths: Iterable<string>) {
	// Keep legacy rows and old signatures eligible until their next migration. Always verify decrypted paths.
	const prefix = journalKeyPrefix()
	if (!prefix) {
		return undefined
	}
	const signatures = Array.from(paths, (path) => prefix + signJournalValue(JSON.stringify([pool, path])))
	return or(needsSignature(prefix), sql`${facts.pathSignature}=any(${sql.param(signatures)}::text[])`)
}

export async function backfillJournalPaths() {
	const prefix = journalKeyPrefix()
	if (!prefix) {
		return
	}
	let afterId: string | undefined
	while (true) {
		// Lock only one batch of readable evidence and preserve the Journal's version and timestamp.
		const rows = await db.transaction(async (transaction) => {
			const batch = await transaction
				.select({ id: facts.id, pool: facts.pool, evidence: facts.evidence })
				.from(facts)
				.where(and(ne(facts.status, "outdated"), needsSignature(prefix), afterId ? gt(facts.id, afterId) : undefined))
				.orderBy(facts.id)
				.limit(100)
				.for("update")
			// Stop after the last page.
			if (!batch.length) {
				return batch
			}
			// Update only the private lookup value.
			const values = batch.map(({ id, pool, evidence }) => sql`(${id},${journalPathSignature(pool, evidence.path)})`)
			await transaction.execute(sql`update ${facts} set path_signature=paths.signature
 from (values ${sql.join(values, sql`, `)}) as paths(id,signature) where ${facts.id}=paths.id`)
			return batch
		})
		// Resume after the last committed ID.
		if (rows.length < 100) {
			return
		}
		afterId = rows.at(-1)?.id
	}
}

import { personalSourceKinds } from "@carlnotes/contracts/enums"
import { toHtmlText, toOneLineText } from "@carlnotes/contracts/text"
import { connectionPool, db } from "@carlnotes/db"
import { findings, resources, scans } from "@carlnotes/db/schema/scans"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { attachments, sources, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { toReviewContextHash } from "@carlnotes/pipeline/review/topicContext"
import { and, desc, eq, inArray, isNotNull, isNull, lt, lte, ne, notExists, or, sql } from "drizzle-orm"
import { privatePath } from "../evalPrivate"
import { type Material, savePrivate } from "./labelCards"
import { matchesReport, verifiedOwner } from "./reportEvidence"

// read only a verified public owner's reports and their preserved inputs
export async function exportAnswers(): Promise<void> {
	if (!Bun.env.DATABASE_URL || Bun.env.DATABASE_WS_PROXY) {
		throw Error("No verified owner or read endpoint")
	}
	if (await Bun.file(privatePath("cards.json")).exists()) {
		throw Error("Existing export preserved")
	}
	// keep ownership and source checks in a single read-only snapshot
	try {
		const selection = await db.transaction(
			async (tx) => {
				// require both previously exported public Topics to belong to the same Evan administrator
				const anchors = ["8b5250c1-3c25-4dad-8562-ce49cb3fff76", "feed7979-a4a3-48d1-8fc0-ac34b07ca71d"]
				const owners = await tx
					.select({ id: topics.ownerId })
					.from(topics)
					.innerJoin(users, eq(users.id, topics.ownerId))
					.where(
						and(
							eq(topics.visibility, "public"),
							inArray(topics.id, anchors),
							eq(users.role, "admin"),
							sql`${users.name} ~* '^Evan( |$)'`,
						),
					)
				const account = verifiedOwner(owners)
				const published = and(
					eq(topics.visibility, "public"),
					eq(topics.ownerId, account.id),
					notExists(tx.select({ one: sql`1` }).from(attachments).where(eq(attachments.topicId, topics.id))),
				)
				const eligible = and(
					published,
					isNull(topics.inspectionKind),
					notExists(
						tx
							.select({ one: sql`1` })
							.from(sources)
							.where(and(eq(sources.topicId, topics.id), inArray(sources.kind, [...personalSourceKinds]))),
					),
				)
				// exclude edits and links without the original article
				const written = await tx
					.select({ answer: topicPosts.summary, title: topicPosts.title, body: topicPosts.html })
					.from(topicPosts)
					.innerJoin(topics, eq(topics.id, topicPosts.topicId))
					.where(
						and(
							published,
							eq(topicPosts.authorUserId, account.id),
							eq(topicPosts.kind, "written"),
							isNotNull(topicPosts.publishedAt),
							isNull(topicPosts.editedAt),
							isNotNull(topicPosts.summary),
							ne(topicPosts.summary, ""),
							ne(topicPosts.html, ""),
						),
					)
					.orderBy(desc(topicPosts.publishedAt))
					.limit(10)
				// match the written summary's title and character limit
				const posts: Material[] = written.flatMap(({ answer, title, body }) => {
					const content = toHtmlText(body).slice(0, 12000)
					return content.trim() && answer?.trim()
						? [{ kind: "topic-post-summary", answer, source: `${toOneLineText(title)}\n\n${content}` }]
						: []
				})
				// exclude incomplete runs, changed topics, existing post context and private inputs
				const reports = await tx
					.select({
						id: scans.id,
						topicId: topics.id,
						title: topics.name,
						prompt: topics.prompt,
						answer: scans.scanSummary,
						kept: scans.keptCount,
						filtered: scans.filteredCount,
						finished: scans.finishedAt,
						consulted: sql<
							{ kind: string; status: string }[]
						>`(select jsonb_agg(jsonb_build_object('kind', entry->>'sourceKind','status',entry->>'status')) from jsonb_array_elements(${scans.sourceResults}->'sources') entry)`,
					})
					.from(scans)
					.innerJoin(topics, eq(topics.id, scans.topicId))
					.where(
						and(
							eligible,
							eq(scans.ownerId, account.id),
							eq(scans.status, "succeeded"),
							isNotNull(scans.finishedAt),
							or(lt(topics.updatedAt, scans.startedAt), sql`${scans.keptCount} > 0`),
							lte(scans.keptCount, 20),
							isNotNull(scans.sourceResults),
							isNotNull(scans.scanSummary),
							ne(scans.scanSummary, ""),
							notExists(
								tx
									.select({ one: sql`1` })
									.from(topicPosts)
									.where(and(eq(topicPosts.topicId, topics.id), lte(topicPosts.publishedAt, scans.startedAt))),
							),
							sql`not exists (select 1 from jsonb_array_elements(${scans.sourceResults}->'sources') entry where entry->>'sourceKind' in ('ai_agent','email') or entry->>'status' <> 'ok')`,
						),
					)
					.orderBy(desc(scans.finishedAt))
					.limit(120)
				// read public evidence in one bounded batch and keep each item tied to its own report
				const items = await tx
					.select({
						scanId: findings.scanId,
						title: resources.title,
						url: resources.url,
						score: findings.relevanceScore,
						note: findings.relevanceExplanation,
						contextHash: findings.reviewedContextHash,
					})
					.from(findings)
					.innerJoin(scans, and(eq(scans.id, findings.scanId), eq(scans.topicId, findings.topicId)))
					.innerJoin(resources, eq(resources.id, findings.resourceId))
					.where(
						and(
							inArray(
								scans.id,
								reports.map((report) => report.id),
							),
							eq(findings.reviewedContentHash, resources.contentHash),
							eq(findings.sourceVisibility, "public"),
							eq(findings.personalSourceScoreBonus, 0),
							lte(resources.fetchedAt, scans.finishedAt),
							lte(findings.createdAt, scans.finishedAt),
						),
					)
				const grouped = Map.groupBy(items, (item) => item.scanId)
				const notes: Material[] = []
				for (const row of reports) {
					if (!row.finished || !row.answer || !row.consulted?.length || notes.length >= 10) {
						continue
					}
					// verify even a revised Topic against the original review context
					const kept = grouped.get(row.id) ?? []
					const hash = toReviewContextHash({ name: row.title, context: row.prompt })
					if (!matchesReport(kept, row.kept, hash)) {
						continue
					}
					const entries = kept.map((f) => `${f.title ?? f.url} — ${f.url} — ${f.score.toFixed(2)}\n${f.note}`)
					const source = [
						row.title,
						row.prompt,
						row.finished.toISOString().slice(0, 10),
						row.consulted.map((s) => `${s.kind} ${s.status}`).join(", "),
						`${row.kept} kept, ${row.filtered} filtered`,
						...entries,
					].join("\n\n")
					notes.push({ kind: "scan-report", answer: row.answer, source })
				}
				return { notes, posts, candidates: reports.length }
			},
			{ accessMode: "read only", isolationLevel: "repeatable read" },
		)
		console.log(
			"Verified owner. Eligible reports, written summaries and candidate scans",
			selection.notes.length,
			selection.posts.length,
			selection.candidates,
		)
		// deduplicate eligible answers before writing the owner-only file
		const records = [...new Map([...selection.notes, ...selection.posts].map((r) => [r.answer, r])).values()]
		if (records.length > 0) {
			savePrivate("public.json", records)
		}
	} catch (e) {
		throw Error(
			e instanceof Error && e.message === "Owner verification failed"
				? e.message
				: "Public export failed, no raw details recorded",
		)
	} finally {
		await connectionPool.end()
	}
}

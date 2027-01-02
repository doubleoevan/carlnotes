import type { InspectionKind } from "@carlnotes/contracts/enums"
import { toGitHubPermalink, toShownLines } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { type StoredInspectionReportCard, toOpenCount } from "@carlnotes/contracts/inspectionReportCards"
import {
	FINDING_TYPE_SUBJECTS,
	INSPECTION_KIND_NAMES,
	INSPECTION_SUBJECT_NAMES,
} from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import { toUnmergedFindingFilter } from "@carlnotes/db/inspectionReports"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { toReadableTopicFilter } from "@carlnotes/db/topicViewAccess"
import { embedPrivateVectors } from "@carlnotes/models/models"
import { cosineSimilarity } from "ai"
import { and, asc, desc, eq, isNotNull, or } from "drizzle-orm"
import { toSpokenServerNames } from "../inspections/serverPlaceholders"
import { MAX_RESOURCE_CHARS, MAX_RETRIEVED_FINDINGS } from "./chatRetrievalLimits"

// Repository text stays encrypted at rest. Shortlist by identifiers before embedding a bounded batch in memory.
const MAX_INSPECTION_CHAT_FINDINGS = 250
const MAX_INSPECTION_QUERY_TERMS = 48
const EXACT_TERM_WEIGHT = 0.15
const MAX_INSPECTION_CHAT_EMBEDDINGS = 24
const MAX_INSPECTION_EMBEDDING_CHARS = 640
const INSPECTION_EMBEDDING_TIMEOUT_MS = 3000

type InspectionChatQuery = {
	topicId: string
	userId: string
	inspectionKind: InspectionKind
	isCustomerPaid?: boolean
	// only platform turns outside Security can supply a vector
	question: string
	questionVector: number[] | null
	litellmApiKey?: string
}

/** Read only the report and issue fields an authorized reader sees on this inspection Topic. */
export async function retrieveInspectionContext(query: InspectionChatQuery): Promise<string | null> {
	// Check the reader and current GitHub grant before decrypting repository names or reading findings.
	const { topicId, userId, inspectionKind } = query
	const [repository] = await db
		.select({
			githubOwner: authorizedRepositoryColumns.githubOwner,
			githubName: authorizedRepositoryColumns.githubName,
		})
		.from(topics)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, topics.id))
		.where(and(eq(topics.id, topicId), eq(topics.inspectionKind, inspectionKind), toReadableTopicFilter(userId)))
	if (!repository) {
		return null
	}

	// Comparison publishes the issues before the recording finishes. Ignore unfinished and failed first reads.
	const [findings, [publication]] = await Promise.all([
		readInspectionChatFindings(topicId),
		db
			.select({
				reportCard: inspections.reportCard,
				startedAt: inspections.startedAt,
				commitSha: inspections.commitSha,
				inspectionPackageChanges: inspections.inspectionPackageChanges,
			})
			.from(inspections)
			.where(
				and(
					eq(inspections.topicId, topicId),
					or(isNotNull(inspections.findingsWrittenAt), eq(inspections.status, "succeeded")),
				),
			)
			.orderBy(desc(inspections.startedAt))
			.limit(1),
	])

	// Match each package change to its issue. Older reports can also have standalone changes.
	const packagePublication = publication?.inspectionPackageChanges
	const packageChangesByFingerprint = Map.groupBy(
		packagePublication?.rows ?? [],
		(packageChange) => packageChange.inspectionFindingFingerprint,
	)
	const issues = findings.map((finding) => {
		// Consume linked changes once so only standalone changes remain.
		const packageChanges = packageChangesByFingerprint.get(finding.fingerprint) ?? []
		packageChangesByFingerprint.delete(finding.fingerprint)
		return toInspectionIssue(finding, repository, packageChanges)
	})
	for (const packageChanges of packageChangesByFingerprint.values()) {
		issues.push(...packageChanges.map(toPackageChangeText))
	}

	// Keep the report totals separate from the question's sample of issues. A reply names no private package server.
	const rankedIssues = await rankInspectionIssues(issues.map(toSpokenServerNames), query)
	return [
		`${INSPECTION_KIND_NAMES[inspectionKind]} inspection of ${repository.githubOwner}/${repository.githubName}`,
		publication
			? `Inspected ${publication.startedAt.toISOString().slice(0, 10)} at ${publication.commitSha ?? "an unrecorded commit"}`
			: "No published inspection yet.",
		toReportSummary(publication?.reportCard),
		packagePublication?.incomplete && "Partial coverage. Some dependencies or releases could not be verified.",
		...rankedIssues,
	]
		.filter(Boolean)
		.join("\n\n")
}

// Leave out the Fix Prompt, private guidance, repository code and the reader's notes.
const inspectionChatColumns = {
	fingerprint: inspectionFindings.fingerprint,
	title: inspectionFindings.title,
	findingType: inspectionFindings.findingType,
	subject: inspectionFindings.subject,
	status: inspectionFindings.status,
	severity: inspectionFindings.severity,
	mechanism: inspectionFindings.mechanism,
	fix: inspectionFindings.fix,
	filePath: inspectionFindings.filePath,
	symbolName: inspectionFindings.symbolName,
	startLine: inspectionFindings.startLine,
	endLine: inspectionFindings.endLine,
	focusLine: inspectionFindings.focusLine,
	lastSeenCommitSha: inspectionFindings.lastSeenCommitSha,
	lastSeenAt: inspectionFindings.lastSeenAt,
	isNotInspected: inspectionFindings.isNotInspected,
}
type InspectionChatFinding = Pick<typeof inspectionFindings.$inferSelect, keyof typeof inspectionChatColumns>

// Read the highest-priority issues first, without the merged ones, then use the question to rank them.
async function readInspectionChatFindings(topicId: string): Promise<InspectionChatFinding[]> {
	const finding = inspectionFindings
	return db
		.select(inspectionChatColumns)
		.from(finding)
		.where(and(eq(finding.topicId, topicId), toUnmergedFindingFilter(topicId)))
		.orderBy(
			asc(finding.status),
			asc(finding.severityRank),
			asc(finding.severity),
			desc(finding.lastSeenAt),
			asc(finding.id),
		)
		.limit(MAX_INSPECTION_CHAT_FINDINGS)
}

function toInspectionIssue(
	finding: InspectionChatFinding,
	repository: { githubOwner: string; githubName: string },
	packageChanges: InspectionPackageChange[],
): string {
	// Link to the same commit and line window as the issue popup.
	const permalink = toGitHubPermalink({
		...repository,
		commitSha: finding.lastSeenCommitSha,
		filePath: finding.filePath,
		...toShownLines(finding),
	})
	const subject = INSPECTION_SUBJECT_NAMES[finding.subject ?? FINDING_TYPE_SUBJECTS[finding.findingType]]
	return [
		finding.title ?? finding.findingType,
		`${subject} · ${finding.status} · ${finding.severity} · last seen ${finding.lastSeenAt.toISOString().slice(0, 10)}`,
		finding.isNotInspected && "Outside the latest inspection.",
		`${finding.symbolName} in ${finding.filePath} · ${permalink}`,
		...packageChanges.map(toPackageChangeText),
		finding.mechanism,
		`Suggested fix: ${finding.fix}`,
	]
		.filter(Boolean)
		.join("\n")
}

function toPackageChangeText(packageChange: InspectionPackageChange): string {
	// a version that no lockfile confirms is only what the build asks for
	const declaredNote = packageChange.isDeclaredPackageVersion ? " (declared, with no lockfile)" : ""
	return [
		`${packageChange.packageName} ${packageChange.installedPackageVersion}${declaredNote} · ${packageChange.packageChangeKinds.join(", ")} · latest stable ${packageChange.latestStablePackageVersion}`,
		packageChange.packageChangeSummary,
		packageChange.packageChangeReason,
		packageChange.packageEvidenceUrl,
	].join("\n")
}

function toReportSummary(report?: StoredInspectionReportCard | null): string {
	if (!report) {
		return "No score available."
	}
	// Report counts include issues outside the retrieved sample.
	const subjects = report.subjects.map(
		(row) => `${row.subject === "unknown" ? "Other" : INSPECTION_SUBJECT_NAMES[row.subject]} ${row.score}%`,
	)
	return [
		`Report: ${report.score === null ? report.coverageLabel : `${report.score}%`} · ${toOpenCount(report.severityCounts)} open · ${report.fixedCount} fixed · ${report.dismissedCount} dismissed`,
		...subjects,
	].join("\n")
}

async function rankInspectionIssues(
	issues: string[],
	{ isCustomerPaid, inspectionKind, question, questionVector, litellmApiKey }: InspectionChatQuery,
): Promise<string[]> {
	// Exact terms preserve package names, filenames and symbols that a semantic match can miss.
	const terms = [...new Set(question.toLowerCase().match(/[\p{L}\p{N}_.@/-]{3,}/gu) ?? [])].slice(
		0,
		MAX_INSPECTION_QUERY_TERMS,
	)
	const candidates = issues
		.map((issue) => {
			// Bound each issue before scoring so the evidence that matched appears in the reply context.
			const text = issue.slice(0, MAX_RESOURCE_CHARS)
			const lowercaseIssueText = text.toLowerCase()
			const matchedTermCount = terms.filter((term) => lowercaseIssueText.includes(term)).length
			return { text, matchedTermCount }
		})
		.sort((a, b) => b.matchedTermCount - a.matchedTermCount)
		.slice(0, MAX_INSPECTION_CHAT_EMBEDDINGS)

	// Reuse the question vector that ranked the docs. A failed embedding still leaves the text matches available.
	// A Security Topic's issues are never embedded, so they stay on Claude Opus.
	const vectors =
		!isCustomerPaid && inspectionKind !== "security" && questionVector && litellmApiKey && candidates.length > 1
			? await embedPrivateVectors(
					candidates.map(({ text }) => text.slice(0, MAX_INSPECTION_EMBEDDING_CHARS)),
					{ litellmApiKey, maxRetries: 0, abortSignal: AbortSignal.timeout(INSPECTION_EMBEDDING_TIMEOUT_MS) },
				).catch(() => [])
			: []
	const ranked = candidates.map(({ text, matchedTermCount }, index) => {
		// Words and meaning both count. A missing embedding contributes no similarity.
		const vector = vectors[index]
		const similarity = questionVector && vector ? cosineSimilarity(questionVector, vector) : 0
		return { text, score: similarity + EXACT_TERM_WEIGHT * matchedTermCount }
	})

	// the best-scored issues first, as many as a chat turn reads
	return ranked
		.sort((a, b) => b.score - a.score)
		.slice(0, MAX_RETRIEVED_FINDINGS)
		.map(({ text }) => text)
}

// loads the guide sections that a Skill job reads, and keeps them in memory between the job's runs
import { DAY_MS } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { isReadySharedSource } from "@carlnotes/db/contentFilters"
import { skillExtractionCalls } from "@carlnotes/db/schema/packageSkills"
import { findings, resources } from "@carlnotes/db/schema/scans"
import { sources } from "@carlnotes/db/schema/topics"
import { and, eq, inArray, or, sql } from "drizzle-orm"
import { setNewestEntry } from "../inspections/setNewestEntry"
import { toTopicMemoryFindingFilter } from "../topicMemoryEvidence"
import type { SkillEvidenceRequest, SkillJobEvidence } from "./collectSkillEvidence"
import { collectSkillEvidenceInChildProcess } from "./collectSkillEvidenceProcess"
import type { SkillEvidence } from "./skillGuideSources"
import type { SkillExtraction } from "./skillWriterReceipts"

// how long this process caches a job's evidence, and for how many jobs. one collection can take over a hundred
// requests from the GitHub limit that the Inspections share, and hundreds of open jobs take turns for most of a day. one
// guide takes 200 KB on average and 500 KB at most in twelve packages
const SKILL_EVIDENCE_CACHE_MS = DAY_MS
const SKILL_EVIDENCE_CACHE_JOB_LIMIT = 500
const skillEvidenceByJobId = new Map<string, SkillJobEvidence & { expiresAtMs: number }>()

/**
 * Returns the guide sections that a job can read and what could not be found, from the job's last collection in this
 * process if that one is recent. Throws an error if the package's guides could not be collected.
 */
export async function loadSkillEvidence(skillJob: SkillExtraction, signal: AbortSignal): Promise<SkillJobEvidence> {
	// collect the evidence again once the cached one has expired
	let skillEvidence = skillEvidenceByJobId.get(skillJob.id)
	if (!skillEvidence || Date.now() > skillEvidence.expiresAtMs) {
		const collectedSkillEvidence = await collectSkillEvidenceInChildProcess(
			await loadSkillEvidenceRequest(skillJob),
			signal,
		)
		skillEvidence = { ...collectedSkillEvidence, expiresAtMs: Date.now() + SKILL_EVIDENCE_CACHE_MS }
		setNewestEntry({
			entries: skillEvidenceByJobId,
			maxEntries: SKILL_EVIDENCE_CACHE_JOB_LIMIT,
			key: skillJob.id,
			value: skillEvidence,
		})
	}

	// match the sections to the ones that earlier runs read
	const guideSections = await keepFirstReadUrls(skillJob.id, skillEvidence.guideSections)
	return { guideSections, gaps: skillEvidence.gaps }
}

/**
 * Forgets a job's cached evidence, so that its next run in this process collects it again.
 */
export function forgetSkillEvidence(skillExtractionId: string): void {
	skillEvidenceByJobId.delete(skillExtractionId)
}

// load what a job's collection starts from: the links that its Scan's Findings keep, or its Topic's Sources
async function loadSkillEvidenceRequest(skillJob: SkillExtraction): Promise<SkillEvidenceRequest> {
	const { name: packageName, scanId, topicId, createdAt } = skillJob
	if (scanId) {
		return { kind: "scan", packageName, scanFindingUrls: await loadScanFindingUrls({ scanId, topicId }) }
	}

	// a job over a day old reads what can be found without GitHub
	const isGitHubRequired = Date.now() - createdAt.getTime() < DAY_MS
	return { kind: "guide", packageName, topicSourceUrls: await loadPublicSourceUrls(topicId), isGitHubRequired }
}

// a job's Scan and the Topic that it scanned
type LoadScanFindingUrlsOptions = { scanId: string; topicId: string }

// load the links of the Findings that a job's Scan kept, in the order that the Findings were saved
async function loadScanFindingUrls({ scanId, topicId }: LoadScanFindingUrlsOptions): Promise<string[]> {
	const isScanFinding = or(eq(findings.scanId, scanId), eq(findings.foundScanId, scanId))

	// leave out what the public Topic does not show
	const scanFindings = await db
		.select({ url: resources.url })
		.from(findings)
		.innerJoin(resources, eq(resources.id, findings.resourceId))
		.where(and(toTopicMemoryFindingFilter(topicId), isScanFinding))
		.orderBy(findings.id)
	return scanFindings.map(({ url }) => url)
}

// load the addresses of a Topic's ready public Sources, which are only hints. the discovery checks each one against the
// registry's record
async function loadPublicSourceUrls(topicId: string): Promise<string[]> {
	const topicSources = await db
		.select({ config: sources.config })
		.from(sources)
		.where(and(eq(sources.topicId, topicId), isReadySharedSource, inArray(sources.kind, ["url", "rss"])))
	return topicSources.flatMap(({ config }) => (typeof config.url === "string" ? [config.url] : []))
}

// give each section the url that an earlier run read it under. a guide on a default branch has the branch's commit in
// its url, so after a push every section would look unread and would be paid for again
async function keepFirstReadUrls(skillExtractionId: string, guideSections: SkillEvidence[]): Promise<SkillEvidence[]> {
	// leave out the package's list of versions, which every stored section repeats
	const { source: sourceColumn } = skillExtractionCalls
	const earlierSections = await db
		.select({ url: sql<string | null>`${sourceColumn}->>'url'`, text: sql<string | null>`${sourceColumn}->>'text'` })
		.from(skillExtractionCalls)
		.where(eq(skillExtractionCalls.extractionId, skillExtractionId))
		.orderBy(skillExtractionCalls.createdAt)

	// keep the first url of each section that was read, and leave a new section's own
	const firstReadUrlBySectionKey = new Map<string, string>()
	for (const { url, text } of earlierSections) {
		if (url && text && !firstReadUrlBySectionKey.has(toSectionKey({ url, text }))) {
			firstReadUrlBySectionKey.set(toSectionKey({ url, text }), url)
		}
	}
	return guideSections.map((guideSection) => ({
		...guideSection,
		url: firstReadUrlBySectionKey.get(toSectionKey(guideSection)) ?? guideSection.url,
	}))
}

// a section's url without its commit, and the section's text
function toSectionKey({ url, text }: Pick<SkillEvidence, "url" | "text">): string {
	return `${url.replace(/\/[a-f\d]{40}\//, "/")}\n${text}`
}

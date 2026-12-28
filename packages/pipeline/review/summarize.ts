import { personalSourceKinds } from "@carlnotes/contracts/enums"
// the scan report: a short write-up of what one Scan found, filtered, and spent

import { CHEAP_COST_PER_MILLION_TOKENS, tokenCost } from "@carlnotes/models/budget"
import { runModelCall } from "@carlnotes/models/modelCallRetry"
import { cheapModel } from "@carlnotes/models/models"
import { throwPrivateModelError } from "@carlnotes/models/privateModelErrors"
import { PRIVATE_MODEL_OPTIONS } from "@carlnotes/models/privateModelOptions"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { type Budget, charge } from "@carlnotes/models/scanBudget"
import { reportError } from "@carlnotes/server/monitoring"
import { generateText } from "ai"
import type { TopicContext } from "./topicContext"
import { countFilteredResources, type KeptFinding, type ReviewOutcome } from "./track"

// how many kept findings the report lists in full before it just counts the rest
const MAX_TOPIC_SCAN_REPORT_FINDINGS = 20

// one Source's ingestion outcome, as the report's sources section lists it "fallback" means the Source ran
export type ScannedSource = {
	sourceKind: string
	status: "ok" | "fallback" | "failed" | "skipped"
	fallbackMode?: string
	reason?: string
}

// the values the scan report prompt is rendered with
type ScanPromptData = {
	topicName: string
	topicContext: string
	date: string
	// the Scan's totals, its Sources' outcomes, and what it spent
	reviewOutcome: ReviewOutcome
	scannedSources: ScannedSource[]
	budget: Budget
}

/**
 * Runs the given summarize callback, returning an empty summary if it throws an error.
 */
export async function toTopicScanSummary(scanId: string, summarize: () => Promise<string>): Promise<string> {
	try {
		return await summarize()
	} catch {
		// the Scan still succeeds with real Findings, so an empty recap is the only thing the user sees from a summary error
		console.error(`scan report failed for scan ${scanId}, leaving the summary empty`)
		reportError(new Error("Scan report generation failed"), "scan-report", { scanId })
		return ""
	}
}

/**
 * Writes the scan report for one Scan. Throws when the model returns nothing.
 */
export async function summarizeTopicScan(
	topicContext: TopicContext,
	reviewOutcome: ReviewOutcome,
	scannedSources: ScannedSource[],
	budget: Budget,
	litellmApiKey?: string,
): Promise<string> {
	// render the prompt over this Scan's own numbers
	const date = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })
	const reportPrompt = await buildScanReportPrompt({
		topicName: topicContext.name,
		topicContext: topicContext.text,
		date,
		reviewOutcome,
		scannedSources,
		budget,
	})

	// ask the cheap model for the write-up, waiting out a rate limit, then charge what it cost
	const { text, usage } = await runModelCall({
		runAttempt: () =>
			generateText({
				model: cheapModel(litellmApiKey),
				prompt: reportPrompt.prompt,
				maxRetries: 0,
				...PRIVATE_MODEL_OPTIONS,
			}),
		isPrivate: true,
		waitDeadlineAt: budget.modelCallWaitDeadlineAt,
		label: "scan-report",
	}).catch(throwPrivateModelError)
	charge(budget, "scoringCheap", tokenCost(usage.totalTokens ?? 0, CHEAP_COST_PER_MILLION_TOKENS))

	// a blank answer is a failed call, so it throws an error instead of returning an empty report
	const reportText = withoutEmptyFindingsHeading(text.trim())
	if (reportText.length === 0) {
		throw new Error(`scan report came back empty after ${usage.totalTokens ?? 0} tokens`)
	}
	return reportText
}

/**
 * Drops a trailing findings heading the model left with no links under it.
 */
export function withoutEmptyFindingsHeading(reportText: string): string {
	// the prompt asks for the heading only when a scan kept findings. a quiet scan has nothing to
	// link, so the heading a slip leaves behind is dropped instead of rendering over an empty list
	return reportText.replace(/(?:^|\n+) *(?:#{1,6} *)?\*{0,2}findings:?\*{0,2} *$/i, "")
}

/**
 * Builds the scan report prompt from summarize-topic-scan.md.
 */
export async function buildScanReportPrompt(promptData: ScanPromptData): Promise<BuiltPrompt> {
	const { template, name, registryPrompt } = await fetchPromptTemplate("summarize-topic-scan")

	// fill the template
	const prompt = writePrompt(
		template,
		{
			topicName: promptData.topicName,
			topicContext: promptData.topicContext,
			keptFindingsBlock: toKeptFindingsBlock(promptData.reviewOutcome.keptFindings),
			sourcesBlock: toSourcesBlock(promptData.scannedSources),
		},
		{
			date: promptData.date,
			filteredBreakdown: toFilteredResourcesReport(promptData.reviewOutcome),
			costLine: toCostLine(promptData.budget),
		},
	)
	return { prompt, name, registryPrompt }
}

// lists each kept finding with its title, url, relevance score, and note
function toKeptFindingsBlock(keptFindings: KeptFinding[]): string {
	if (keptFindings.length === 0) {
		return "none"
	}

	// one bullet per finding, up to the listing limit
	const findingLines = keptFindings.slice(0, MAX_TOPIC_SCAN_REPORT_FINDINGS).map((finding) => {
		const relevanceNote = finding.relevanceExplanation || "no note"
		return `- ${finding.title ?? finding.url} — ${finding.url} — score ${finding.relevanceScore.toFixed(2)}\n  note: ${relevanceNote}`
	})

	// count whatever the limit left off
	const unlistedCount = keptFindings.length - MAX_TOPIC_SCAN_REPORT_FINDINGS
	if (unlistedCount > 0) {
		findingLines.push(`…and ${unlistedCount} more kept findings not listed`)
	}
	return findingLines.join("\n")
}

// counts the filtered resources by reason, and shows the failed total. the deferred count stays out.
function toFilteredResourcesReport(reviewOutcome: ReviewOutcome): string {
	// Give the writer the recorded totals before the list is truncated. Exclude failed and deferred pages.
	const kept = reviewOutcome.keptFindings.length
	const filtered = countFilteredResources(reviewOutcome)
	const totals = `${kept} kept, ${filtered} filtered, ${kept + filtered} total`
	const filterReasonLines = Object.entries(reviewOutcome.filteredCounts).map(
		([filterReason, filteredCount]) => `- ${filterReason}: ${filteredCount}`,
	)
	return [totals, ...filterReasonLines, `- failed during review: ${reviewOutcome.failedCount}`].join("\n")
}

// lists each Source with its kind, how it ended, any fallback it used, and why it failed
function toSourcesBlock(scannedSources: ScannedSource[]): string {
	if (scannedSources.length === 0) {
		return "none recorded"
	}

	// one bullet per Source
	return scannedSources
		.filter((source) => !personalSourceKinds.some((kind) => kind === source.sourceKind))
		.map((scannedSource) => {
			// name the fallback and the failure reason, if any
			const fallbackNote = scannedSource.fallbackMode ? ` — fell back to ${scannedSource.fallbackMode}` : ""
			const failureNote = scannedSource.reason ? ` — ${scannedSource.reason}` : ""
			return `- ${scannedSource.sourceKind}: ${scannedSource.status}${fallbackNote}${failureNote}`
		})
		.join("\n")
}

/**
 * Returns the Scan's total spend with its per-stage breakdown, ingestion first as it is charged.
 */
export function toCostLine(budget: Budget): string {
	const { ingestion, embedding, fetch, scoringCheap, scoringPremium } = budget.stageCosts
	return `total $${budget.spentDollars.toFixed(4)} — ingestion $${ingestion.toFixed(4)}, embedding $${embedding.toFixed(4)}, fetch $${fetch.toFixed(4)}, cheap scoring $${scoringCheap.toFixed(4)}, premium scoring $${scoringPremium.toFixed(4)}`
}

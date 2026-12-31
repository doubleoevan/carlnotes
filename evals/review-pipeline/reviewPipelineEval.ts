// the review pipeline eval runs the real review path over a labeled corpus and reports precision, recall, and cost per
// topic. the eval makes real model calls and runs as a script:
//   bun run eval:review-pipeline                      measure every fixture beside this file
//   bun run eval:review-pipeline --with-examples      score with the topic's rated and bookmarked pages as examples
//   bun run eval:review-pipeline --export <topicId>   write a fixture from a public Topic, under the prd config
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { connectionPool } from "@carlnotes/db"
import { EMBED_COST_PER_MILLION_TOKENS, tokenCost } from "@carlnotes/models/budget"
import { embedVector } from "@carlnotes/models/models"
import { charge, newBudget } from "@carlnotes/models/scanBudget"
import { shutdownTelemetry, startTelemetry } from "@carlnotes/models/telemetry"
import { isRelevant, type Resource } from "@carlnotes/pipeline/review/filter"
import { scoreResource } from "@carlnotes/pipeline/review/resourceScoring"
import { meetsMemoryScore } from "@carlnotes/pipeline/review/scorePolicy"
import { embedQuery, type ScoreExamplePage, toScoreContextText } from "@carlnotes/pipeline/review/topicContext"
import { toPercentLabel } from "../evalLabels"
import { type CachedPage, exportFixture, FIXTURES_DIRECTORY, PAGE_CACHE_DIRECTORY } from "./reviewPipelineExport"

// one labeled Resource. what an ingester would have returned, plus the label that the eval measures against
export type LabeledResource = {
	title: string | null
	url: string
	// the ingester's snippet and the page body. an exported row's snippet and body come from the page cache.
	// a written row holds its own text
	snippet?: string | null
	content?: string
	// the medium, which decides the bar the gate measures this row against. a row written without one
	// measures as an article
	kind?: Resource["kind"]
	// the label. null means unlabeled, and the eval rejects a fixture with an unlabeled Resource
	isRelevant: boolean | null
	// where the label came from: rating, bookmark, reading, or written. a reading is a person's reading of the page
	// against the topic, and a written row was written for the eval with its own text and label
	labelSource?: "rating" | "bookmark" | "reading" | "written"
}

// the fixture to measure, its name, and how to measure it. with examples, the score prompt lists the pages labeled from
// a rating or a bookmark, the way a Scan lists the topic's liked, bookmarked, and rated-down pages
type MeasureFixtureOptions = { name: string; fixture: EvalFixture; isScoredWithExamples?: boolean }

// one topic's fixture: its context and its labeled Resources
export type EvalFixture = { topic: { name: string; context: string }; labeledResources: LabeledResource[] }

// what one fixture's run produced
type EvalResult = { name: string; precision: number; recall: number; costUsd: number; resourceCount: number }

// pick the mode from the arguments, only if this file runs as a script
if (import.meta.main) {
	const exportTopicId = Bun.argv.includes("--export") ? Bun.argv[Bun.argv.indexOf("--export") + 1] : undefined

	// export writes a fixture to label, and the default measures the whole pipeline
	if (Bun.argv.includes("--compare-reviews")) {
		const { printReviewMatrix } = await import("./reviewMatrix")
		await printReviewMatrix(Bun.argv[Bun.argv.indexOf("--compare-reviews") + 1])
	} else if (Bun.argv.includes("--writer-controls")) {
		// Keep synthetic controls separate from full reviews and export.
		const { checkReviewWriters } = await import("./reviewWriterControls")
		await checkReviewWriters(Bun.argv[Bun.argv.indexOf("--writer-controls") + 1])
	} else if (Bun.argv.includes("--panel-controls")) {
		const { checkReviewPanel } = await import("./reviewPanelControls")
		await checkReviewPanel()
	} else if (Bun.argv.includes("--topic-memory-cases")) {
		// Use the matched synthetic Memory cases.
		const { compareTopicMemories } = await import("./topicMemoryComparison")
		await compareTopicMemories()
	} else if (Bun.argv.includes("--topic-memories")) {
		// measure latency independently of the paired comparisons
		const { measureTopicMemorySelection } = await import("./topicMemorySelectionEval")
		await measureTopicMemorySelection()
	} else if (exportTopicId) {
		await exportFixture(exportTopicId)
	} else {
		await measureFixtures()
	}

	// close the pool so the run exits instead of hanging on to an idle connection
	await connectionPool.end()
}

// run every fixture and print the table the README includes
async function measureFixtures(): Promise<void> {
	// turn on tracing, so an eval run shows up in Langfuse like a Scan does
	startTelemetry()

	// list the fixture files, and fail if there are none
	const fixtureFiles = readdirSync(FIXTURES_DIRECTORY).filter((file) => file.endsWith(".json"))
	if (fixtureFiles.length === 0) {
		console.error(
			`no fixtures in ${FIXTURES_DIRECTORY}. write one, or run: bun run eval:review-pipeline --export <topicId>`,
		)
		process.exitCode = 1
		return
	}

	// measure the fixtures one at a time. an exported row's snippet and body come from the page cache.
	// a written row holds its own text
	const isScoredWithExamples = Bun.argv.includes("--with-examples")
	const results: EvalResult[] = []
	for (const fixtureFile of fixtureFiles) {
		const fixtureName = fixtureFile.replace(/\.json$/, "")
		const fixture = JSON.parse(readFileSync(join(FIXTURES_DIRECTORY, fixtureFile), "utf8")) as EvalFixture
		const cachedFixture = toCachedFixture(fixtureName, fixture)
		results.push(await measureFixture({ name: fixtureName, fixture: cachedFixture, isScoredWithExamples }))
	}

	// print the table and close the tracing
	printResults(results)
	await shutdownTelemetry()
}

/**
 * Runs one fixture's Resources through the real embed-filter and full scoring.
 * Exported so the eval smoke can exercise the eval on a tiny inline fixture before a real corpus is labeled.
 */
export async function measureFixture({
	name,
	fixture,
	isScoredWithExamples = false,
}: MeasureFixtureOptions): Promise<EvalResult> {
	// an unlabeled fixture would report a meaningless number, so reject it outright
	const labeledResources = fixture.labeledResources
	const unlabeledCount = labeledResources.filter((labeledResource) => labeledResource.isRelevant === null).length
	if (unlabeledCount > 0) {
		throw new Error(`${name}: ${unlabeledCount} of ${labeledResources.length} resources are unlabeled`)
	}

	// the topic embedding the relevance gate compares against, charged the way the pipeline charges it,
	// so the reported cost per topic includes it
	const budget = newBudget()
	const topicText = fixture.topic.context.trim() || fixture.topic.name
	const topicEmbedding = await embedQuery(topicText)
	charge(budget, "embedding", tokenCost(Math.ceil(topicText.length / 4), EMBED_COST_PER_MILLION_TOKENS))

	// the text that the score prompt reads. the topic's text, plus the rated and bookmarked pages with --with-examples
	const topicScoreText = isScoredWithExamples ? toExampleScoreText(topicText, labeledResources) : topicText

	// each Resource goes through the access gate, then the same full score as a Scan
	const predictions: boolean[] = []
	for (const labeledResource of labeledResources) {
		predictions.push(await isPredictedRelevant(labeledResource, topicEmbedding, topicScoreText, budget))
	}

	// precision and recall against the labels
	const labels = labeledResources.map((labeledResource) => labeledResource.isRelevant === true)
	return {
		name,
		...toPrecisionRecall(predictions, labels),
		costUsd: budget.spentDollars,
		resourceCount: labeledResources.length,
	}
}

// whether the pipeline should surface this Resource: it clears the relevance gate and then scores high enough to promote
async function isPredictedRelevant(
	resource: LabeledResource,
	topicEmbedding: number[],
	topicScoreText: string,
	budget: ReturnType<typeof newBudget>,
): Promise<boolean> {
	// the gate first, exactly as a Scan runs it, charging the embedding the way the pipeline does
	const documentText = `${resource.title ?? ""}\n${resource.snippet ?? ""}`.trim() || resource.url
	const embedding = await embedVector(documentText)
	charge(budget, "embedding", tokenCost(Math.ceil(documentText.length / 4), EMBED_COST_PER_MILLION_TOKENS))
	const similarity = toCosineSimilarity(embedding, topicEmbedding)

	// filter with the embedding against the bar for this resource kind, since a video clears a lower bar than an article
	if (!isRelevant(similarity, resource.kind ?? "read")) {
		return false
	}

	// Preserve the historic score metric. The delivered comparison measures actual pruning separately.
	const { score, isUnsafe } = await scoreResource(resource.content ?? "", topicScoreText, budget)
	return !isUnsafe && meetsMemoryScore(score)
}

/**
 * Precision and recall of the predictions against the labels. An empty denominator reports 0 instead of NaN.
 */
export function toPrecisionRecall(predictions: boolean[], labels: boolean[]): { precision: number; recall: number } {
	// the three counts the two ratios need
	const truePositives = predictions.filter((prediction, index) => prediction && labels[index]).length
	const predictedCount = predictions.filter(Boolean).length
	const labeledCount = labels.filter(Boolean).length
	return {
		precision: predictedCount === 0 ? 0 : truePositives / predictedCount,
		recall: labeledCount === 0 ? 0 : truePositives / labeledCount,
	}
}

// cosine similarity between two embeddings, the same measure the relevance gate applies
function toCosineSimilarity(resourceEmbedding: number[], topicEmbedding: number[]): number {
	// both vectors are l2-normalized by the embedding helper, so the dot product is the cosine
	return resourceEmbedding.reduce((sum, value, index) => sum + value * (topicEmbedding[index] ?? 0), 0)
}

// print the results as the Markdown table the README includes
function printResults(results: EvalResult[]): void {
	console.log("\n| topic | resources | precision | recall | cost |")
	console.log("|---|---|---|---|---|")
	for (const result of results) {
		console.log(
			`| ${result.name} | ${result.resourceCount} | ${toPercentLabel(result.precision)} | ${toPercentLabel(result.recall)} | $${result.costUsd.toFixed(4)} |`,
		)
	}
}

// the fixture with each page's snippet and body filled from the fixture's page cache. text that the fixture holds
// itself stays, and a page with no body in either place throws an error
function toCachedFixture(fixtureName: string, fixture: EvalFixture): EvalFixture {
	const pageCachePath = join(PAGE_CACHE_DIRECTORY, `${fixtureName}.json`)
	const pageCache = existsSync(pageCachePath)
		? (JSON.parse(readFileSync(pageCachePath, "utf8")) as Record<string, CachedPage>)
		: {}

	// fill each page's body, and throw an error on the first page that has no body
	const labeledResources = fixture.labeledResources.map((labeledResource) => {
		const cachedPage = pageCache[labeledResource.url]
		const content = labeledResource.content ?? cachedPage?.content
		if (content === undefined) {
			throw new Error(`${fixtureName}: no page body for ${labeledResource.url}. run --export ${fixtureName} first`)
		}

		// keep a snippet that the fixture holds itself, and fall back to the cached snippet
		return { ...labeledResource, snippet: labeledResource.snippet ?? cachedPage?.snippet ?? null, content }
	})
	return { ...fixture, labeledResources }
}

// the topic's text with the example pages. the pages that a rating or a bookmark labeled relevant,
// and the pages that a rating labeled not relevant
function toExampleScoreText(topicText: string, labeledResources: LabeledResource[]): string {
	const ratedOrBookmarkedResources = labeledResources.filter(
		(labeledResource) => labeledResource.labelSource === "rating" || labeledResource.labelSource === "bookmark",
	)
	const toScoreExamplePage = ({ title, url }: LabeledResource): ScoreExamplePage => ({ title, url })
	return toScoreContextText(topicText, {
		likedOrBookmarkedPages: ratedOrBookmarkedResources.filter(({ isRelevant }) => isRelevant).map(toScoreExamplePage),
		ratedDownPages: ratedOrBookmarkedResources.filter(({ isRelevant }) => isRelevant === false).map(toScoreExamplePage),
	})
}

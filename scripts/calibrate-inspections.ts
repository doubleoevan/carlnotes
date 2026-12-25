import type { InspectionModel } from "@carlnotes/contracts/enums"
import { toPriceWeightedInspectionBytes } from "@carlnotes/contracts/inspectionEstimates"
import { db } from "@carlnotes/db"
import { inspectionModelCalls, inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { toInspectableFiles } from "@carlnotes/pipeline/inspections/inspectableFiles"
import { readInspectionCommitPages } from "@carlnotes/pipeline/inspections/inspectionCommitPages"
import { readInspectionProgress } from "@carlnotes/pipeline/inspections/inspectionProgress"
import { and, eq, like, ne } from "drizzle-orm"
import { fitInspectionEstimates, projectInspectionCost } from "./inspectionCalibration"

// Load exactly one finished Inspection.
async function readInspectionSample(
	inspectionIdPrefix: string,
): Promise<{ id: string; kind: string; includeInFit: boolean; projection: ReturnType<typeof projectInspectionCost> }> {
	checkInspectionIdPrefix(inspectionIdPrefix)

	const inspectionRows = await db
		.select({
			id: inspections.id,
			topicId: inspections.topicId,
			kind: inspections.inspectionKind,
			quoteCents: inspections.readEstimateCents,
			usage: inspections.findingUsage,
			actualDollars: inspections.cost,
			customerModelCents: inspections.customerModelCents,
			inspectableBytes: inspections.inspectableBytes,
			reportCard: inspections.reportCard,
			readMode: inspections.readMode,
			resumedFrom: inspections.resumedFrom,
			startedAt: inspections.startedAt,
			findingsWrittenAt: inspections.findingsWrittenAt,
		})
		.from(inspections)
		.where(and(like(inspections.id, `${inspectionIdPrefix}%`), ne(inspections.status, "running")))
		.limit(2)
	const inspectionRow = inspectionRows[0]
	if (!inspectionRow || inspectionRows.length !== 1) {
		throw new Error("No unique finished Inspection matches that ID.")
	}
	// Read the original selection, the cursor's unique file lists and the script receipts.
	const { id, topicId, kind } = inspectionRow
	const storedCommit = topicId ? await readInspectionCommitPages({ inspectionId: id, topicId: topicId }) : null
	const findingPass = topicId ? ((await readInspectionProgress(id, topicId))?.pass ?? null) : null
	const inspectionCharges = await db
		.select({ key: inspectionSteps.stepKey, cost: inspectionSteps.cost })
		.from(inspectionSteps)
		.where(eq(inspectionSteps.inspectionId, id))
	// Measure cache charges separately from script receipts.
	const modelCalls = await db
		.select({ call: inspectionModelCalls.measurement })
		.from(inspectionModelCalls)
		.where(eq(inspectionModelCalls.inspectionId, id))
		.orderBy(inspectionModelCalls.startedAt)
	// Apply current file rules to the saved selection.
	const snapshotFiles = storedCommit?.snapshotFiles ?? new Map<string, string>()
	const treeEntries = [...snapshotFiles].map(([path, fileText]) => ({ path, size: Buffer.byteLength(fileText) }))
	const selection = toInspectableFiles({ treeEntries, inspectionKind: kind, modulePaths: null, measureOnly: true })
	const fileSizes = new Map(selection.files.map((file) => [file.path, file.size]))
	const inspectableBytes = selection.inspectableBytes || inspectionRow.inspectableBytes || 0
	const findingUsage = inspectionRow.usage ?? findingPass?.usage
	const actualDollars = Number(inspectionRow.actualDollars) + inspectionRow.customerModelCents / 100
	const scriptDollars = inspectionCharges.reduce(
		(subtotalDollars, charge) => subtotalDollars + (charge.key.startsWith("script:") ? Number(charge.cost) : 0),
		0,
	)
	// Keep the stored area totals when a legacy step lacks file identities.
	const subjects = Object.entries(findingUsage?.bySubject ?? {}).map(([subject, subjectUsage]) =>
		measureInspectionSubject(subject, subjectUsage, findingPass, fileSizes, modelCalls),
	)

	// Normalize variable charges by the model recorded at the time of the read.
	const priceRatio = toInspectionPriceRatio(
		id,
		inspectableBytes,
		findingUsage?.inspectionModel ?? findingPass?.usage.inspectionModel,
	)
	const projection = projectInspectionCost({
		actualDollars,
		inspectableBytes,
		subjects,
		isComplete: !!inspectionRow.reportCard && !inspectionRow.reportCard.isPartial,
		isPackageReview: kind === "upgrades",
		scriptDollars,
		priceRatio,
	})
	// A resumed or incremental run pays for only part of its original selection.
	const includeInFit = isFullInspectionSample(inspectionRow)
	// Distinguish the Inspection spend rows from separately charged media.
	const formattedQuote =
		inspectionRow.quoteCents == null ? "unavailable" : `$${(inspectionRow.quoteCents / 100).toFixed(2)}`
	const reportMinutes = minutesToReport(inspectionRow.startedAt, inspectionRow.findingsWrittenAt)
	console.log(
		id.slice(0, 8),
		kind,
		inspectionRow.readMode,
		"quote",
		formattedQuote,
		`actual $${actualDollars.toFixed(2)}`,
		"scaled complete read",
		projection.weight ? `$${projection.scaledDollars.toFixed(2)}` : "insufficient evidence",
		inspectableBytes,
		"bytes",
		includeInFit ? projection.weight : 0,
		"weight",
		reportMinutes?.toFixed(2) ?? "unknown",
		"min to report",
	)
	return { id, kind, projection, includeInFit }
}

function toInspectionPriceRatio(
	id: string,
	inspectableBytes: number,
	inspectionModel: InspectionModel | undefined,
): number {
	// Disclose the reference rate when neither stored record names the selected model.
	if (!inspectionModel) {
		console.log(id.slice(0, 8), "has no stored reader model. Using anthropicPremium reference prices.")
	}
	const scopeBytes = Math.max(inspectableBytes, 1)
	return (
		toPriceWeightedInspectionBytes({
			inspectableBytes: scopeBytes,
			inspectionModel: inspectionModel ?? "anthropicPremium",
		}) / scopeBytes
	)
}

function isFullInspectionSample(inspectionRow: { readMode: string; resumedFrom: string | null }): boolean {
	return inspectionRow.readMode === "full" && !inspectionRow.resumedFrom
}
async function main(): Promise<void> {
	const ids = [...new Set(Bun.argv.slice(2))]
	if (!ids.length) {
		throw new Error("Usage: bun run inspections:calibrate INSPECTION_ID [INSPECTION_ID ...]")
	}
	// Avoid loading multiple large snapshots at once.
	const samples: Awaited<ReturnType<typeof readInspectionSample>>[] = []
	for (const id of ids) {
		const sampleResult = await readInspectionSample(id)
		if (!samples.some((inspectionSample) => inspectionSample.id === sampleResult.id)) {
			samples.push(sampleResult)
		}
	}
	// Fit each kind independently, with no writes to the database or repository.
	for (const kind of new Set(samples.map((inspectionSample) => inspectionSample.kind))) {
		const kindSamples = samples
			.filter((row) => row.kind === kind && row.includeInFit)
			.map((inspectionSample) => inspectionSample.projection)
		// Keep the individual costs even when none of these reads can set a full-read rate.
		if (!kindSamples.length) {
			console.log("Full-read fit skipped for incremental or resumed reads", kind)
			continue
		}
		// Keep a separate rate for each kind.
		console.log("Summary", kind, JSON.stringify(fitInspectionEstimates(kindSamples, kind === "upgrades")))
	}
}
try {
	await main()
} catch (error) {
	// Protect encrypted payloads and connection details on a failed read.
	console.error(
		"Failed",
		error instanceof Error && /^(Supply|Usage|No unique)/.test(error.message)
			? error.message
			: "Unable to read stored usage.",
	)
	process.exit(1)
}
process.exit(0)

// Use only the recorded files opened by this subject.
function measureInspectionSubject(
	subject: string,
	subjectUsage: import("@carlnotes/contracts/inspectionFindings").InspectionSubjectUsage,
	findingPass: import("@carlnotes/pipeline/inspections/inspectionCheckpoint").InspectionFindingPassCheckpoint | null,
	fileSizes: Map<string, number>,
	modelCalls: { call: import("@carlnotes/contracts/inspectionModelCalls").InspectionModelAttempt }[],
): typeof subjectUsage & { openedFileBytes: number; setupDollars: number } {
	const readPaths = findingPass?.subjectReads?.[subject]
	const scopePaths = findingPass?.scopePathsBySubject?.[subject]
	const sumFileBytes = (paths: string[]): number =>
		paths.reduce((totalBytes, path) => totalBytes + (fileSizes.get(path) ?? 0), 0)
	const openedFileBytes = readPaths ? sumFileBytes(readPaths) : 0
	const hasMeasuredScope = scopePaths && fileSizes.size && readPaths && openedFileBytes
	// Print aggregate timings and cache charges only, without source or paths.
	const finderTurns = modelCalls
		.map((attemptRow) => attemptRow.call)
		.filter((call) => call.role === "finder" && call.subject === subject)
	// Count the first prompt cache fill once, even when the area stopped early.
	const firstTurn = finderTurns.find((turn) => turn.status === "succeeded" && turn.tokens)
	const setupDollars = (firstTurn?.tokens?.cacheWrite ?? 0) * (firstTurn?.rates.cacheCreationInputTokenCost ?? 0)
	const cacheWriteDollars = finderTurns.reduce(
		(subtotalDollars, call) =>
			subtotalDollars + (call.tokens?.cacheWrite ?? 0) * call.rates.cacheCreationInputTokenCost,
		0,
	)
	const cacheReadDollars = finderTurns.reduce(
		(subtotalDollars, call) => subtotalDollars + (call.tokens?.cacheRead ?? 0) * call.rates.cacheReadInputTokenCost,
		0,
	)
	// Keep all original file counts visible in the comparison.
	console.log(
		subject,
		subjectUsage.filesRead,
		subjectUsage.scopeFiles,
		openedFileBytes,
		"bytes in opened files, cache write/read $",
		cacheWriteDollars.toFixed(4),
		cacheReadDollars.toFixed(4),
	)
	// Fall back to the saved counts when the original scope is unavailable.
	if (!hasMeasuredScope) {
		return { ...subjectUsage, openedFileBytes, setupDollars }
	}
	// Use the cost of the observed read with the eligible scope at the same commit.
	return {
		...subjectUsage,
		filesRead: readPaths.filter((filePath) => fileSizes.has(filePath)).length,
		scopeFiles: scopePaths.filter((filePath) => fileSizes.has(filePath)).length,
		scopeBytes: sumFileBytes(scopePaths),
		setupDollars,
		openedFileBytes,
	}
}

// Reject patterns before the indexed prefix search.
function checkInspectionIdPrefix(inspectionIdPrefix: string): void {
	if (!/^[a-f0-9-]{8,36}$/i.test(inspectionIdPrefix)) {
		throw new Error("Supply an Inspection ID or a unique prefix of at least eight characters.")
	}
}

// Preserve missing publication times for legacy records.
function minutesToReport(startedAt: Date, publishedAt: Date | null): number | null {
	return publishedAt ? (publishedAt.getTime() - startedAt.getTime()) / 60000 : null
}

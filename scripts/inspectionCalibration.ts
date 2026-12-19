import type { InspectionSubjectUsage } from "@carlnotes/contracts/inspectionFindings"

// Measure both the number and size of the files opened by this area.
type InspectionSubjectSample = Pick<
	InspectionSubjectUsage,
	"scopeFiles" | "scopeBytes" | "filesRead" | "coverage" | "dollars"
> & {
	openedFileBytes: number
	setupDollars?: number
}
/**
 * Scales observed reading costs by file count and bytes while counting setup once.
 */
export function projectInspectionSubjectCost(subjectUsage: InspectionSubjectSample): number | null {
	const { dollars, coverage, scopeBytes, scopeFiles, filesRead, openedFileBytes } = subjectUsage
	if (coverage === "read" || !scopeFiles) {
		return dollars
	}
	// Leave unread areas for the run's observed rate.
	if (!filesRead) {
		return null
	}
	// Average the two independent projections, falling back to file counts on older checkpoints.
	const setupDollars = Math.min(dollars, subjectUsage.setupDollars ?? 0)
	const readingDollars = dollars - setupDollars
	const fileProjectionDollars = (readingDollars / filesRead) * scopeFiles
	const byteProjectionDollars = openedFileBytes
		? (readingDollars / openedFileBytes) * scopeBytes
		: fileProjectionDollars
	return Math.max(dollars, setupDollars + (fileProjectionDollars + byteProjectionDollars) / 2)
}

type InspectionCostSample = {
	isPackageReview?: boolean
	subjects: InspectionSubjectSample[]
	actualDollars: number
	inspectableBytes: number
	isComplete: boolean
	scriptDollars: number
	priceRatio: number
}
type InspectionCostProjection = Pick<InspectionCostSample, "inspectableBytes" | "scriptDollars" | "priceRatio"> & {
	scaledDollars: number
	weight: number
	fixedDollars: number
}
/**
 * Projects complete coverage and weights the result by the available evidence.
 */
export function projectInspectionCost({
	subjects,
	actualDollars,
	inspectableBytes,
	isComplete,
	scriptDollars,
	priceRatio,
	isPackageReview,
}: InspectionCostSample): InspectionCostProjection {
	// Keep architecture, checks and publication separate from scoped work.
	const subjectCostDollars = subjects.reduce((sum, subjectUsage) => sum + subjectUsage.dollars, 0)
	const setupDollars = subjects.reduce(
		(sum, subjectUsage) => sum + Math.min(subjectUsage.setupDollars ?? 0, subjectUsage.dollars),
		0,
	)
	const fixedDollars = subjects.length ? Math.max(0, actualDollars - subjectCostDollars) : actualDollars
	const subjectProjections = subjects.map(projectInspectionSubjectCost)
	const observedSubjects = subjects.filter((_, index) => subjectProjections[index] !== null)
	const observedBytes = observedSubjects.reduce((totalBytes, subjectUsage) => totalBytes + subjectUsage.scopeBytes, 0)
	const observedDollars = subjectProjections.reduce<number>(
		(subtotalDollars, value) => subtotalDollars + (value ?? 0),
		0,
	)
	// Approximate an entirely unread area's rate only from the other areas of the same read.
	const scaledDollars =
		fixedDollars +
		subjects.reduce(
			(sum, subjectUsage, index) =>
				sum +
				(subjectProjections[index] ??
					(observedBytes ? (subjectUsage.scopeBytes * observedDollars) / observedBytes : subjectUsage.dollars)),
			0,
		)
	// Give a complete read four times a projection's weight.
	const isMeasured =
		isComplete && subjects.every((subjectUsage) => !subjectUsage.scopeFiles || subjectUsage.coverage === "read")
	const weight = isMeasured ? 1 : observedBytes || (isPackageReview && actualDollars > 0) ? 0.25 : 0
	return {
		scaledDollars,
		weight,
		inspectableBytes,
		fixedDollars: fixedDollars + setupDollars,
		scriptDollars,
		priceRatio,
	}
}

/**
 * Fits fixed, variable and script charges from stored Inspection costs.
 */
export function fitInspectionEstimates(
	samples: InspectionCostProjection[],
	isTechStack: boolean,
): {
	defaultEstimateFixedCents: number
	defaultEstimateCentsPerMegabyte: number
	defaultEstimateScriptCents: number
} | null {
	// Include only samples with usable measurements and normalize to the reference model.
	const eligibleSamples = samples.filter((sample) => sample.weight > 0 && sample.inspectableBytes > 0)
	const totalWeight = eligibleSamples.reduce((sum, sample) => sum + sample.weight, 0)
	if (!totalWeight) {
		return null
	}
	const weightedMean = (value: (sample: (typeof eligibleSamples)[number]) => number): number =>
		eligibleSamples.reduce((sum, sample) => sum + sample.weight * value(sample), 0) / totalWeight
	// Estimate fixed work only from runs with itemized receipts or a bounded package shortlist.
	const itemizedSamples = eligibleSamples.filter((sample) => isTechStack || sample.scaledDollars > sample.fixedDollars)
	const itemizedWeight = itemizedSamples.reduce((sum, sample) => sum + sample.weight, 0)
	const fixedDollars = itemizedWeight
		? itemizedSamples.reduce((sum, sample) => sum + sample.weight * sample.fixedDollars, 0) / itemizedWeight
		: 0
	// Apply the observed variable costs to one megabyte.
	const dollarsPerMegabyte = weightedMean(
		(sample) =>
			(Math.max(
				0,
				sample.scaledDollars -
					(sample.fixedDollars === sample.scaledDollars && !isTechStack ? fixedDollars : sample.fixedDollars),
			) *
				1e6) /
			sample.inspectableBytes /
			sample.priceRatio,
	)
	// Round once at the boundary with the estimate constants.
	return {
		defaultEstimateFixedCents: Math.round(100 * fixedDollars),
		defaultEstimateCentsPerMegabyte: Math.round(100 * dollarsPerMegabyte),
		defaultEstimateScriptCents: Math.round(100 * weightedMean((sample) => sample.scriptDollars)),
	}
}

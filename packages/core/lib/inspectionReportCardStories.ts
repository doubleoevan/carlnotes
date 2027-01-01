// the invented report card the web and mobile report card stories show: the one a member reads with Fix all, and the
// one a visitor reads without it
import type {
	InspectionCoveragePage,
	InspectionReportCard,
	InspectionReportCardSubject,
} from "@carlnotes/contracts/inspectionReportCards"
import {
	INSPECTION_KIND_NAMES,
	INSPECTION_KINDS,
	type InspectionSubject,
	inspectionGapLabels,
} from "@carlnotes/contracts/inspections"

/** The fictional inspection Topic the stories grade. */
export const INSPECTION_REPORT_CARD_STORY_TOPIC = {
	id: "story-topic",
	name: "Bean Market Performance inspection",
	inspectionKind: "performance" as const,
}

// one subject's row: its score and its open findings by severity
function toStorySubject(
	subject: InspectionSubject,
	score: number,
	[critical, high, medium, low]: [number, number, number, number],
): InspectionReportCardSubject {
	return { subject, score, severityCounts: { critical, high, medium, low } }
}

// the report card: two subjects with open findings and five with none
const STORY_REPORT_CARD: InspectionReportCard = {
	score: 88.42,
	scoreChange: 10.3,
	severityCounts: { critical: 1, high: 2, medium: 3, low: 1 },
	openCount: 7,
	fixedCount: 4,
	dismissedCount: 2,
	inspectedLineCount: 48_210,
	gradedAt: "2026-12-05T12:00:00.000Z",
	subjects: [
		toStorySubject("databaseQueries", 71.36, [1, 1, 2, 0]),
		toStorySubject("hotPathIo", 92.18, [0, 1, 1, 1]),
		toStorySubject("memoryAndAllocation", 100, [0, 0, 0, 0]),
		toStorySubject("frontendRenderingAndBundle", 100, [0, 0, 0, 0]),
		toStorySubject("concurrencyAndJobs", 100, [0, 0, 0, 0]),
		toStorySubject("aiCalls", 100, [0, 0, 0, 0]),
		toStorySubject("capacityAndDeploys", 100, [0, 0, 0, 0]),
	],
}

/** The report card as a member and as a visitor read it. */
export const INSPECTION_REPORT_CARD_STORY_READS = {
	member: { reportCard: STORY_REPORT_CARD, canFixAll: true },
	ungraded: {
		reportCard: {
			...STORY_REPORT_CARD,
			score: null,
			scoreChange: null,
			isPartial: true,
			coverageLabel: "0 of 7 areas finished",
			subjects: [],
			ungradedSubjects: STORY_REPORT_CARD.subjects.map(({ subject }) => ({ subject, reason: "incomplete" as const })),
		} as InspectionReportCard,
		canFixAll: true,
		coverage: {
			id: "first",
			offset: 0,
			total: 2,
			lines: [
				{ reason: inspectionGapLabels.subject, item: "Database queries: 56 of 532 files" },
				{ reason: inspectionGapLabels.subject, item: "Hot-path I/O: 51 of 1,124 files" },
			],
		} satisfies InspectionCoveragePage,
	},
	partial: {
		coverage: {
			id: "later",
			offset: 0,
			total: 3,
			lines: [
				{ reason: inspectionGapLabels.subject, item: "Worker reliability: 86 of 161 files" },
				{ reason: inspectionGapLabels.static },
				{ item: "src/orders/repository.ts", reason: inspectionGapLabels.reader },
			],
		} satisfies InspectionCoveragePage,
		reportCard: {
			...STORY_REPORT_CARD,
			isPartial: true,
			scoreChange: null,
			coverageLabel: "Partial: 5 of 6 areas",
			subjects: STORY_REPORT_CARD.subjects.slice(0, 5),
			ungradedSubjects: [
				{ subject: "aiCalls", reason: "noEvidence" as const },
				{ subject: "capacityAndDeploys", reason: "incomplete" as const },
			],
		} as InspectionReportCard,
		canFixAll: true,
	},
	// a read that finished every area and missed three kinds of follow-up checks
	missedChecks: {
		reportCard: STORY_REPORT_CARD,
		canFixAll: true,
		coverage: {
			id: "finished",
			offset: 0,
			total: 3,
			lines: [
				{ reason: inspectionGapLabels.earlierRecheck },
				{ reason: inspectionGapLabels.recheck },
				{ reason: inspectionGapLabels.guidance },
			],
		} satisfies InspectionCoveragePage,
	},
	visitor: { reportCard: STORY_REPORT_CARD, canFixAll: false },
} as const

// a kind's own subjects under the Performance story's score, totals and subject scores
function toKindStoryReportCard(inspectionKind: "quality" | "security"): InspectionReportCard {
	return {
		...STORY_REPORT_CARD,
		subjects: INSPECTION_KINDS[inspectionKind].subjects.map((inspectionSubject, index) => ({
			...(STORY_REPORT_CARD.subjects[index] ?? toStorySubject(inspectionSubject, 100, [0, 0, 0, 0])),
			subject: inspectionSubject,
		})),
	}
}

// Use the actual Code Quality subjects under the same score and totals.
export const CODE_QUALITY_STORY_REPORT_CARD = toKindStoryReportCard("quality")

/** The Stack health score stays in Report. Package changes appear in Issues. */
const TECH_STACK_STORY_REPORT_CARD: InspectionReportCard = {
	...STORY_REPORT_CARD,
	score: 96.28,
	scoreChange: null,
	severityCounts: { critical: 0, high: 0, medium: 1, low: 1 },
	openCount: 2,
	fixedCount: 0,
	dismissedCount: 0,
	subjects: [toStorySubject("stackHealth", 96.28, [0, 0, 1, 1])],
}

// Keep the report heading and scores aligned with the kind in both apps’ stories.
const STORY_REPORT_CARDS = {
	performance: STORY_REPORT_CARD,
	quality: CODE_QUALITY_STORY_REPORT_CARD,
	upgrades: TECH_STACK_STORY_REPORT_CARD,
	security: { ...toKindStoryReportCard("security"), fixedWithProofTestCount: 1 },
}

/** Pair the inspection story with its report and export scope. */
export function toInspectionStoryReport(inspectionKind: keyof typeof STORY_REPORT_CARDS): {
	topic: { id: string; name: string; inspectionKind: keyof typeof STORY_REPORT_CARDS }
	reportCard: InspectionReportCard
} {
	return {
		topic: {
			id: INSPECTION_REPORT_CARD_STORY_TOPIC.id,
			name: `Bean Market ${INSPECTION_KIND_NAMES[inspectionKind]} inspection`,
			inspectionKind,
		},
		reportCard: STORY_REPORT_CARDS[inspectionKind],
	}
}

/** The README badge of a complete, a partial and an ungraded report, with the text each badge shows. */
export const INSPECTION_README_BADGE_STORY_REPORTS: {
	reportState: "complete" | "partial" | "ungraded"
	score: number | null
	partialOpenCount?: number
	badgeText: string
}[] = [
	{ reportState: "complete", score: 91.5, badgeText: "91.50%" },
	{ reportState: "partial", score: 87.25, partialOpenCount: 7, badgeText: "87.25%" },
	{ reportState: "ungraded", score: null, partialOpenCount: 20, badgeText: "20 issues" },
]

/**
 * Pairs each story Topic with its overall score. A Security Topic is invite only, because it is never public, and every
 * other kind's is public.
 */
export function toInspectionReadmeBadgeStory(inspectionKind: keyof typeof STORY_REPORT_CARDS): {
	topic: ReturnType<typeof toInspectionStoryReport>["topic"] & { visibility: "public" | "invite" }
	score: number | null
} {
	const { topic, reportCard } = toInspectionStoryReport(inspectionKind)
	const visibility = inspectionKind === "security" ? "invite" : "public"
	return { topic: { ...topic, visibility }, score: reportCard.score }
}

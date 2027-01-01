// Show the current findings and gaps beside the grade for the same Inspection.
// Share the report across both apps and gate the Fix Prompt actions on the reader's access.

import { readInspectionReportCard } from "@carlnotes/client/inspectionClient"
import { actionableInspectionFindingStatuses } from "@carlnotes/contracts/inspectionFindings"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import {
	INSPECTION_COVERAGE_PAGE_SIZE,
	type InspectionCoveragePage,
	type InspectionReportCard as InspectionReportCardFields,
	type InspectionReportCardResponse,
	toInspectionScoreText,
	toOpenCount,
} from "@carlnotes/contracts/inspectionReportCards"
import {
	type InspectionSubject,
	inspectionGapLabels,
	inspectionSubjects,
	isPerformanceControlSubject,
} from "@carlnotes/contracts/inspections"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { type InspectionScoreColors, toInspectionScoreColors } from "@carlnotes/nightshift/inspectionReadmeBadge"
import { type ComponentType, type ReactNode, useState } from "react"
import { useInspectionReportCard } from "../hooks/useInspectionReportCard"
import {
	INSPECTION_REPORT_CARD_COPY,
	type InspectionScoreTrend,
	toInspectionScoreTrend,
	toInspectionSubject,
	toInspectionSubjectName,
	toOverallLine,
	toSeverityCountsLine,
} from "../lib/inspectionReportCard"
import { NOT_INSPECTED_LABEL, toTopicInfoTitle } from "../lib/inspectionTopicPage"
import { useVisitAction, visitAction } from "../lib/visitActions"
import type { FixPromptExportScope } from "./FixPromptButton"

export type InspectionScoreBadgeProps = {
	score: string
	scoreColors?: InspectionScoreColors
	size: "large" | "small"
}

// The report heading and export use the same Topic on web and mobile.
export type ReportCardTopic = Pick<TopicResponse, "id" | "name" | "inspectionKind">

function toInspectionReportTitle(topic: ReportCardTopic): string {
	return topic.inspectionKind ? `${toTopicInfoTitle(topic)} report` : "Inspection report"
}

// what the report card shows and does: the report card the read returned, whether the reader may export its issues
// with Fix all, and the call that shows one subject's issues in the issues list under it
export type InspectionReportCardProps = {
	coverage?: InspectionReportCardResponse["coverage"]
	reportCard: InspectionReportCardFields | null
	repositoryActions?: ReactNode
	isPackageCoverageIncomplete?: boolean
	packageCoverageGaps?: PackageCoverageGap[]
	canFixAll: boolean
	onOpenSubject: (subject: InspectionSubject) => void
}

// each app's dialog frame, row, link that shows a subject's issues, and Fix all, the export button under its label
export type InspectionReportCardElements = {
	InspectionCoverageLine: ComponentType<{ coverageLabel: string; coverageReason?: string }>
	Frame: ComponentType<{ title: string; description: string; onClose: () => void; children: ReactNode }>
	// one row: its score as a percent, its name, the line under its name after the overall row's trend with its green up
	// or red down arrow, and the row's Fix all at its right. the overall row is set apart from the subjects' rows
	Row: ComponentType<{
		score?: string
		scoreColors?: InspectionScoreColors
		name: string
		trend?: InspectionScoreTrend | null
		line: ReactNode
		action?: ReactNode
		isOverall?: boolean
	}>
	SkillLink?: ComponentType<{ href: string; children: string; onOpen: () => void }>
	Link: ComponentType<{ label: string; children: string; onOpen: () => void }>
	FixAll: ComponentType<FixPromptExportScope & { topicId: string; topicName: string; label: string }>
}

// the rows' elements: each row, the link that shows a subject's issues, and Fix all
type InspectionReportCardRowsElements = Pick<InspectionReportCardElements, "Row" | "Link" | "FixAll">

// the info popup's elements: its labeled section around the report card, and the rows' elements
export type InspectionReportCardInfoElements = InspectionReportCardRowsElements & {
	Section: ComponentType<{ label: string; children: ReactNode }>
}

/**
 * The report card dialog. A subject link shows that subject's issues in the issues list and closes the dialog.
 */
export function InspectionReportCardDialog({
	coverage,
	reportCard,
	repositoryActions,
	isPackageCoverageIncomplete,
	packageCoverageGaps,
	onOpenSubject,
	onClose,
	elements,
	...rowsProps
}: InspectionReportCardProps & {
	topic: ReportCardTopic
	onClose: () => void
	elements: InspectionReportCardElements
}) {
	useVisitAction("visit_inspection_report_card_viewed", (reportCard || coverage) && rowsProps.topic.id, {
		kind: rowsProps.topic.inspectionKind ?? "unknown",
	})
	// show the subject's issues under the closed dialog
	const handleOpenSubject = (subject: InspectionSubject): void => {
		onOpenSubject(subject)
		onClose()
	}
	const { Frame, SkillLink, InspectionCoverageLine } = elements
	const handleOpenSkill = () => {
		visitAction("visit_inspection_skill_opened", { kind: rowsProps.topic.inspectionKind ?? "unknown" })
		onClose()
	}
	const { description, stackHealthDescription } = INSPECTION_REPORT_CARD_COPY
	const hasIncompleteChecks = !!isPackageCoverageIncomplete || !!packageCoverageGaps?.length
	const isStackHealth = hasIncompleteChecks || reportCard?.subjects.some(({ subject }) => subject === "stackHealth")
	return (
		<Frame
			title={toInspectionReportTitle(rowsProps.topic)}
			description={[
				reportCard?.modelNote,
				reportCard?.skipNote,
				coverage && !reportCard?.coverageLabel && (reportCard ? "Some checks are still due." : "This read is partial."),
				reportCard && reportCard.score !== null && !coverage && (isStackHealth ? stackHealthDescription : description),
				hasIncompleteChecks && !coverage && "Some package checks were incomplete.",
			]
				.filter(Boolean)
				.join(" ")}
			onClose={onClose}
		>
			{coverage && (
				<InspectionCoverage key={coverage.id} page={coverage} topicId={rowsProps.topic.id} elements={elements} />
			)}
			{reportCard && (
				<InspectionReportCardRows
					{...rowsProps}
					coverage={coverage}
					reportCard={reportCard}
					onOpenSubject={handleOpenSubject}
					elements={elements}
				/>
			)}
			{/* Keep withdrawn Skill names as plain text. */}
			{reportCard?.skillsUsed?.map((skill) => {
				const label = `${skill.skillName} · ${skill.packageName} ${skill.installedPackageVersion}`
				const key = [skill.skillTopicId, skill.installedPackageVersion, skill.commit].join("/")
				return skill.skillTopicUrl && SkillLink ? (
					<SkillLink key={key} href={skill.skillTopicUrl} onOpen={handleOpenSkill}>
						{label}
					</SkillLink>
				) : (
					<InspectionCoverageLine key={key} coverageLabel="Skill" coverageReason={label} />
				)
			})}
			{!!reportCard?.unknownPackageVersions && (
				<InspectionCoverageLine
					coverageLabel="Skills"
					coverageReason={`Unknown installed versions · ${reportCard.unknownPackageVersions}`}
				/>
			)}
			{reportCard?.incompleteSkillReview && (
				<InspectionCoverageLine coverageLabel="Skills" coverageReason="Some entries could not be checked." />
			)}
			{!!packageCoverageGaps?.length && (
				<IncompletePackageChecks packageCoverageGaps={packageCoverageGaps} elements={elements} />
			)}
			{repositoryActions}
		</Frame>
	)
}

// Saved pages may carry only a name when historical counters are unavailable.
function hasCoverageRow(coverage: InspectionCoveragePage | undefined, subjectName: string): boolean {
	return !!coverage?.lines.some(
		({ reason, item }) =>
			reason === inspectionGapLabels.subject && (item === subjectName || item?.startsWith(`${subjectName}: `)),
	)
}

// keep the grade visible even when many packages lack evidence
function IncompletePackageChecks({
	packageCoverageGaps,
	elements: { Link, InspectionCoverageLine },
}: {
	packageCoverageGaps: PackageCoverageGap[]
	elements: InspectionReportCardElements
}) {
	const [isExpanded, setIsExpanded] = useState(false)
	// Group repeated checks by package and file.
	const coverageReasonsByLabel = new Map<string, Set<string>>()
	for (const { packageName, filePath, packageCoverageReason } of packageCoverageGaps) {
		const coverageLabel = [packageName, filePath].filter(Boolean).join(" · ") || "Repository"
		const coverageReasons = coverageReasonsByLabel.get(coverageLabel) ?? new Set<string>()
		coverageReasons.add(packageCoverageReason)
		coverageReasonsByLabel.set(coverageLabel, coverageReasons)
	}

	// Count distinct explanations, including multiple checks for the same package.
	const incompleteCheckCount = [...coverageReasonsByLabel.values()].reduce((count, entries) => count + entries.size, 0)
	const label = `${isExpanded ? "Hide" : "Show"} incomplete checks (${incompleteCheckCount})`
	return (
		<>
			<Link label={label} onOpen={() => setIsExpanded((value) => !value)}>
				{label}
			</Link>
			{isExpanded &&
				[...coverageReasonsByLabel]
					.sort(([first], [second]) => first.localeCompare(second))
					.map(([coverageLabel, coverageReasons]) => (
						<InspectionCoverageLine
							key={coverageLabel}
							coverageLabel={coverageLabel}
							coverageReason={[...coverageReasons].join(" ")}
						/>
					))}
		</>
	)
}

/**
 * An inspection Topic's report card in its info popup, under the report card's title, read once the popup opens. The
 * popup has no issues list, so a subject's open issues read as text. It shows nothing until the read holds a report
 * card.
 */
export function InspectionReportCardInfo({
	topic,
	reloadKey,
	elements: { Section, ...rowsElements },
}: {
	topic: ReportCardTopic
	reloadKey: string
	elements: InspectionReportCardInfoElements
}) {
	const reportCardResponse = useInspectionReportCard({ topicId: topic.id, reloadKey })
	useVisitAction("visit_inspection_report_card_viewed", reportCardResponse?.reportCard && topic.id, {
		kind: topic.inspectionKind ?? "unknown",
	})
	if (!reportCardResponse?.reportCard) {
		return null
	}
	return (
		<Section label={toInspectionReportTitle(topic)}>
			<InspectionReportCardRows
				topic={topic}
				reportCard={reportCardResponse.reportCard}
				canFixAll={reportCardResponse.canFixAll}
				elements={rowsElements}
			/>
		</Section>
	)
}

/**
 * The overall row, then a row for each subject this release knows, in the kind's order, each with Fix all for a reader
 * who may use it while the row has open issues. A subject's open issues link to them if a call shows them.
 */
export function InspectionReportCardRows({
	coverage,
	topic,
	reportCard,
	canFixAll,
	onOpenSubject,
	elements: { Row, Link, FixAll },
}: {
	coverage?: InspectionCoveragePage
	topic: ReportCardTopic
	reportCard: InspectionReportCardFields
	canFixAll: boolean
	onOpenSubject?: (subject: InspectionSubject) => void
	elements: InspectionReportCardRowsElements
}) {
	// merge saved grades and ungraded subjects in contract order
	const ungradedRows = reportCard.ungradedSubjects?.filter(({ subject }) => {
		const knownSubject = toInspectionSubject(subject)
		return knownSubject && !hasCoverageRow(coverage, toInspectionSubjectName(knownSubject))
	})
	const subjectRows = [...reportCard.subjects, ...(ungradedRows ?? [])]
	const subjectOrder: readonly string[] = inspectionSubjects
	subjectRows.sort(
		(firstRow, secondRow) => subjectOrder.indexOf(firstRow.subject) - subjectOrder.indexOf(secondRow.subject),
	)

	// Fix all of the open and reopened issues the report card counts, which the latest Inspection read, in severity order,
	// for a row with open issues and a reader who may use it, reading Fix all on the overall row and Fix on a subject's
	const renderFixAll = (openCount: number, subject?: InspectionSubject): ReactNode =>
		canFixAll &&
		openCount > 0 && (
			<FixAll
				topicId={topic.id}
				topicName={topic.name}
				label={subject ? INSPECTION_REPORT_CARD_COPY.fixSubjectLabel : INSPECTION_REPORT_CARD_COPY.fixAllLabel}
				statuses={actionableInspectionFindingStatuses}
				subject={subject}
				order="severity"
				isInspected
			/>
		)
	return (
		<>
			<Row
				score={reportCard.score === null ? undefined : toInspectionScoreText(reportCard.score)}
				scoreColors={toInspectionScoreColors(reportCard.score)}
				name={reportCard.coverageLabel ?? INSPECTION_REPORT_CARD_COPY.overallName}
				trend={toInspectionScoreTrend(reportCard.scoreChange)}
				line={toOverallLine(reportCard)}
				action={renderFixAll(reportCard.openCount)}
				isOverall
			/>
			{subjectRows.map((subjectRow) => {
				// a subject this release does not know shows no row
				const subject = toInspectionSubject(subjectRow.subject)
				if (!subject) {
					return null
				}

				// Keep the ungraded row in the info popup and when the dialog lacks its coverage row.
				if ("reason" in subjectRow) {
					const subjectName = toInspectionSubjectName(subject)
					return (
						<Row
							key={subject}
							name={subjectName}
							line={subjectRow.reason === "incomplete" ? "Incomplete" : NOT_INSPECTED_LABEL}
						/>
					)
				}

				// the open issues by severity, a link to them if there are any and a call shows them
				const severityLine = toSeverityCountsLine(subjectRow.severityCounts)
				const openCount = toOpenCount(subjectRow.severityCounts)
				const subjectName = toInspectionSubjectName(subject)
				return (
					<Row
						key={subject}
						score={toInspectionScoreText(subjectRow.score)}
						name={subjectName}
						line={
							openCount > 0 && onOpenSubject ? (
								<Link
									label={
										isPerformanceControlSubject(subject)
											? `Open issues for ${subjectName}`
											: `Open the ${subjectName.toLowerCase()} issues`
									}
									onOpen={() => onOpenSubject(subject)}
								>
									{severityLine}
								</Link>
							) : (
								severityLine
							)
						}
						action={renderFixAll(openCount, subject)}
					/>
				)
			})}
		</>
	)
}

function InspectionCoverage({
	page,
	topicId,
	elements: { Link, InspectionCoverageLine },
}: {
	page: InspectionCoveragePage
	topicId: string
	elements: InspectionReportCardElements
}) {
	const [coveragePage, setCoveragePage] = useState(page)
	const [coverageStatus, setCoverageStatus] = useState<"loading" | "failed" | "ready">("ready")
	const handleOpenCoveragePage = async (offset: number) => {
		if (coverageStatus === "loading") {
			return
		}
		setCoverageStatus("loading")
		try {
			const { coverage } = await readInspectionReportCard(topicId, offset)
			if (!coverage || coverage.id !== page.id) {
				setCoverageStatus("failed")
				return
			}
			setCoveragePage(coverage)
			setCoverageStatus("ready")
		} catch {
			setCoverageStatus("failed")
		}
	}
	return (
		<>
			{coveragePage.lines.map(({ reason, item }, index) => {
				const isSubjectCoverage = reason === inspectionGapLabels.subject
				const shouldShowSubjectHeading = isSubjectCoverage && coveragePage.lines[index - 1]?.reason !== reason
				return (
					<InspectionCoverageLine
						key={`${reason} ${item ?? ""}`}
						coverageLabel={isSubjectCoverage ? (shouldShowSubjectHeading ? reason : "") : (item ?? reason)}
						coverageReason={isSubjectCoverage ? (item ?? "Incomplete") : item && reason}
					/>
				)
			})}
			{coverageStatus !== "ready" && (
				<InspectionCoverageLine
					coverageLabel="Coverage"
					coverageReason={coverageStatus === "loading" ? "Loading…" : INSPECTION_REPORT_CARD_COPY.coverageUnavailable}
				/>
			)}
			{coveragePage.offset > 0 && (
				<Link
					label="Previous coverage page"
					onOpen={() => void handleOpenCoveragePage(Math.max(0, coveragePage.offset - INSPECTION_COVERAGE_PAGE_SIZE))}
				>
					Previous
				</Link>
			)}
			{coveragePage.offset + coveragePage.lines.length < coveragePage.total && (
				<Link
					label="Next coverage page"
					onOpen={() => void handleOpenCoveragePage(coveragePage.offset + coveragePage.lines.length)}
				>
					Next
				</Link>
			)}
		</>
	)
}

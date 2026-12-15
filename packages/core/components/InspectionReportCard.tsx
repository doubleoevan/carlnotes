import { useVisitAction } from "../lib/visitActions"
// an inspection Topic's report card in each app's dialog and in its info popup: the overall row with its score, its
// trend with a green up or red down arrow, its open issues, the issues the inspection confirmed fixed, and the
// dismissed issues, then a row for each subject with its score and its open issues by severity, whose link in the
// dialog shows the subject's issues in the issues list. a reader who may read Fix Prompts gets Fix all on the overall
// row and Fix on each subject row with open issues, and anyone else sees the rows alone

import { actionableInspectionFindingStatuses } from "@carlnotes/contracts/inspectionFindings"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import {
	type InspectionReportCard as InspectionReportCardFields,
	toInspectionScoreText,
	toOpenCount,
} from "@carlnotes/contracts/inspectionReportCards"
import {
	type InspectionSubject,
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
import { NOT_INSPECTED_LABEL, toInspectionReadLabel, toTopicInfoTitle } from "../lib/inspectionTopicPage"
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
	reportCard: InspectionReportCardFields | null
	repositoryActions?: ReactNode
	isPackageCoverageIncomplete?: boolean
	packageCoverageGaps?: PackageCoverageGap[]
	canFixAll: boolean
	onOpenSubject: (subject: InspectionSubject) => void
}

// each app's dialog frame, row, link that shows a subject's issues, and Fix all, the export button under its label
export type InspectionReportCardElements = {
	PackageCoverageLine: ComponentType<{ coverageLabel: string; packageCoverageReason: string }>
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
	useVisitAction("visit_inspection_report_card_viewed", reportCard && rowsProps.topic.id, {
		kind: rowsProps.topic.inspectionKind ?? "unknown",
	})
	// show the subject's issues under the closed dialog
	const handleOpenSubject = (subject: InspectionSubject): void => {
		onOpenSubject(subject)
		onClose()
	}
	const { Frame } = elements
	const { description, stackHealthDescription } = INSPECTION_REPORT_CARD_COPY
	const hasIncompleteChecks = !!isPackageCoverageIncomplete || !!packageCoverageGaps?.length
	const isStackHealth = hasIncompleteChecks || reportCard?.subjects.some(({ subject }) => subject === "stackHealth")
	return (
		<Frame
			title={toInspectionReportTitle(rowsProps.topic)}
			description={[
				reportCard && (isStackHealth ? stackHealthDescription : description),
				hasIncompleteChecks && "Some checks were incomplete. The score reflects verified issues.",
			]
				.filter(Boolean)
				.join(" ")}
			onClose={onClose}
		>
			{reportCard && (
				<InspectionReportCardRows
					{...rowsProps}
					reportCard={reportCard}
					onOpenSubject={handleOpenSubject}
					elements={elements}
				/>
			)}
			{!!packageCoverageGaps?.length && (
				<IncompletePackageChecks packageCoverageGaps={packageCoverageGaps} elements={elements} />
			)}
			{repositoryActions}
		</Frame>
	)
}

// keep the grade visible even when many packages lack evidence
function IncompletePackageChecks({
	packageCoverageGaps,
	elements: { Link, PackageCoverageLine },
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
						<PackageCoverageLine
							key={coverageLabel}
							coverageLabel={coverageLabel}
							packageCoverageReason={[...coverageReasons].join(" ")}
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
	topic,
	reportCard,
	canFixAll,
	onOpenSubject,
	elements: { Row, Link, FixAll },
}: {
	topic: ReportCardTopic
	reportCard: InspectionReportCardFields
	canFixAll: boolean
	onOpenSubject?: (subject: InspectionSubject) => void
	elements: InspectionReportCardRowsElements
}) {
	// merge saved grades and ungraded subjects in contract order
	const subjectRows = [...reportCard.subjects, ...(reportCard.ungradedSubjects ?? [])]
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
				score={toInspectionScoreText(reportCard.score)}
				scoreColors={toInspectionScoreColors(reportCard.score)}
				name={INSPECTION_REPORT_CARD_COPY.overallName}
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

				// show only the coverage explanation for an ungraded subject
				if ("reason" in subjectRow) {
					return (
						<Row
							key={subject}
							name={toInspectionSubjectName(subject)}
							line={
								subjectRow.reason === "incomplete"
									? `${NOT_INSPECTED_LABEL} · ${toInspectionReadLabel({ readReasons: [subjectRow.reason] })}`
									: NOT_INSPECTED_LABEL
							}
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

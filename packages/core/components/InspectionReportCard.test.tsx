// the report card's rows: each score as a percent, Fix all for a member on the overall row and on each subject row
// with open issues, scoped to the row's subject and the findings the latest Inspection read in severity order, none for
// a visitor, and a link that shows the subject's issues only for a subject with open issues

import { expect, test } from "bun:test"
import { isValidElement, type ReactNode } from "react"
import { INSPECTION_REPORT_CARD_COPY } from "../lib/inspectionReportCard"
import {
	INSPECTION_REPORT_CARD_STORY_READS,
	INSPECTION_REPORT_CARD_STORY_TOPIC,
} from "../lib/inspectionReportCardStories"
import { type InspectionReportCardElements, InspectionReportCardRows } from "./InspectionReportCard"

// elements that render nothing, so the test reads the tree the shared rows return
const ELEMENTS: InspectionReportCardElements = {
	Frame: () => null,
	InspectionCoverageLine: () => null,
	Row: () => null,
	Link: () => null,
	FixAll: () => null,
}

// the story's report card
const { reportCard } = INSPECTION_REPORT_CARD_STORY_READS.member

// every element of a type in the tree, with its props, through the rows' line and action props too
function findElementProps(node: ReactNode, type: unknown): Record<string, unknown>[] {
	// a leaf holds no elements
	if (!isValidElement<{ children?: ReactNode; line?: ReactNode; action?: ReactNode }>(node)) {
		return Array.isArray(node) ? node.flatMap((child) => findElementProps(child, type)) : []
	}

	// this element if it matches, then what it holds
	const ownProps = node.type === type ? [node.props as Record<string, unknown>] : []
	const { children, line, action } = node.props
	return [...ownProps, ...[children, line, action].flatMap((child) => findElementProps(child, type))]
}

// the rows a reader sees, and the subjects their links showed
function toRows(canFixAll: boolean, openedSubjects: string[] = []): ReactNode {
	return InspectionReportCardRows({
		topic: INSPECTION_REPORT_CARD_STORY_TOPIC,
		reportCard,
		canFixAll,
		onOpenSubject: (subject) => openedSubjects.push(subject),
		elements: ELEMENTS,
	})
}

test("a member gets Fix all of the counted issues on the overall row and each subject row with open issues", () => {
	const fixAllProps = findElementProps(toRows(true), ELEMENTS.FixAll)
	const scopes = fixAllProps.map(({ label, subject, order, statuses, isInspected }) => ({
		label,
		subject,
		order,
		statuses,
		isInspected,
	}))
	const counted = { order: "severity", statuses: ["reopened", "open"], isInspected: true }
	expect(scopes).toEqual([
		{ label: "Fix all", subject: undefined, ...counted },
		{ label: "Fix", subject: "databaseQueries", ...counted },
		{ label: "Fix", subject: "hotPathIo", ...counted },
	])
})

test("a member sees coverage and Fix all without any numeric grade before an area finishes", () => {
	const rows = InspectionReportCardRows({
		topic: INSPECTION_REPORT_CARD_STORY_TOPIC,
		...INSPECTION_REPORT_CARD_STORY_READS.ungraded,
		elements: ELEMENTS,
	})
	const reportRows = findElementProps(rows, ELEMENTS.Row)
	expect(reportRows[0]?.name).toBe("0 of 7 areas finished")
	expect(reportRows.map(({ name }) => name)).not.toContain("Database queries")
	expect(reportRows.every(({ score }) => score === undefined)).toBe(true)
	expect(findElementProps(rows, ELEMENTS.FixAll)).toHaveLength(1)
})

test("a visitor sees every row with its score and no Fix all", () => {
	const rows = toRows(false)
	// check the yellow-green band at 88.42%
	expect(findElementProps(rows, ELEMENTS.Row)[0]?.scoreColors).toMatchObject({ backgroundColor: "#95991a" })
	expect(findElementProps(rows, ELEMENTS.FixAll)).toHaveLength(0)
	expect(findElementProps(rows, ELEMENTS.Row).map(({ score }) => score)).toEqual([
		"88.42%",
		"71.36%",
		"92.18%",
		"100%",
		"100%",
		"100%",
		"100%",
		"100%",
	])
})

test("a subject row links to its issues only while it has open ones, and the link shows that subject", () => {
	const openedSubjects: string[] = []
	const linkProps = findElementProps(toRows(false, openedSubjects), ELEMENTS.Link)
	for (const linkProp of linkProps) {
		const handleOpen = linkProp.onOpen as () => void
		handleOpen()
	}
	expect(openedSubjects).toEqual(["databaseQueries", "hotPathIo"])
})

test("the dialog and info popup pass only the name and explanation to ungraded rows and keep older cards intact", () => {
	// exercise both the linked dialog and the read-only info popup
	for (const onOpenSubject of [undefined, () => {}]) {
		const options = {
			topic: INSPECTION_REPORT_CARD_STORY_TOPIC,
			...INSPECTION_REPORT_CARD_STORY_READS.partial,
			coverage: undefined,
			onOpenSubject,
			elements: ELEMENTS,
		}
		const tree = InspectionReportCardRows(options)
		expect(findElementProps(tree, ELEMENTS.Row).slice(-2)).toEqual([
			{ name: "AI guardrails", line: "Not inspected" },
			{ name: "Worker reliability", line: "Incomplete" },
		])
		expect(findElementProps(tree, ELEMENTS.FixAll)).toHaveLength(3)
		expect(findElementProps(tree, ELEMENTS.Link)).toHaveLength(onOpenSubject ? 2 : 0)
		const legacyReportRows = InspectionReportCardRows({
			...options,
			reportCard: { ...options.reportCard, ungradedSubjects: undefined },
		})
		expect(findElementProps(legacyReportRows, ELEMENTS.Row)).toHaveLength(6)
	}
})

test("a graded AI guardrails row links to its issues and has a Fix action before an ungraded Worker reliability row", () => {
	const aiCallsGrade = {
		score: 86.07,
		severityCounts: { critical: 0, high: 0, medium: 1, low: 0 },
		subject: "aiCalls" as const,
	}
	const openedSubjects: string[] = []
	const reportRows = InspectionReportCardRows({
		topic: INSPECTION_REPORT_CARD_STORY_TOPIC,
		reportCard: {
			...reportCard,
			subjects: [...reportCard.subjects.slice(0, 5), aiCallsGrade],
			ungradedSubjects: [{ subject: "capacityAndDeploys", reason: "noEvidence" }],
		},
		canFixAll: true,
		onOpenSubject: (subject) => openedSubjects.push(subject),
		elements: ELEMENTS,
	})
	expect(findElementProps(reportRows, ELEMENTS.FixAll).at(-1)?.subject).toBe("aiCalls")
	const subjectLink = findElementProps(reportRows, ELEMENTS.Link).at(-1)
	expect(subjectLink?.label).toBe("Open issues for AI guardrails")
	const openSubject = subjectLink?.onOpen as () => void
	openSubject()
	expect(openedSubjects).toEqual(["aiCalls"])
})

test("an outdated coverage page points to a fresh report", () => {
	expect(INSPECTION_REPORT_CARD_COPY.coverageUnavailable).toBe("Could not load coverage. Refresh the report.")
})

// the report card's rows: each score as a percent, Fix all for a member on the overall row and on each subject row
// with open issues, scoped to the row's subject and the findings the latest Inspection read in severity order, none for
// a visitor, and a link that shows the subject's issues only for a subject with open issues
import { expect, test } from "bun:test"
import { isValidElement, type ReactNode } from "react"
import {
	INSPECTION_REPORT_CARD_STORY_READS,
	INSPECTION_REPORT_CARD_STORY_TOPIC,
} from "../lib/inspectionReportCardStories"
import { type InspectionReportCardElements, InspectionReportCardRows } from "./InspectionReportCard"

// elements that render nothing, so the test reads the tree the shared rows return
const ELEMENTS: InspectionReportCardElements = {
	Frame: () => null,
	PackageCoverageLine: () => null,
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

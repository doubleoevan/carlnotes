import { INSPECTION_LOG_PAGE_SIZE, INSPECTION_LOG_TITLE } from "@carlnotes/contracts/inspections"
import type { PodcastEpisodeSummary } from "@carlnotes/contracts/podcast"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { type ComponentType, type ReactNode, useState } from "react"
import { toInspectionReadLabel, toRepositoryLineParts } from "../lib/inspectionRepositoryLine"
import { toCentsLabel, toScanTimestamp } from "../lib/labels"
import { useVisitAction } from "../lib/visitActions"

// the Inspection log's words: its title, its pages' name, the line of a Topic with no Inspection, and a row's status
const INSPECTION_LOG_COPY = {
	title: INSPECTION_LOG_TITLE,
	paginationLabel: `${INSPECTION_LOG_TITLE} pages`,
	emptyLine: "Carl hasn't inspected this repository yet.",
	runningLine: "· Inspecting…",
	failedLine: "Failed",
} as const

// each app's collapsible section with its Binder beside the title, the card, a row, its text, the commit link, the
// podcast episode's film and audio pills, and the page numbers
export type InspectionLogElements = {
	Section: ComponentType<{ title: string; titleAside: ReactNode; children: ReactNode }>
	Card: ComponentType<{ children: ReactNode }>
	Row: ComponentType<{ children: ReactNode }>
	Text: ComponentType<{ text: string; tone: "time" | "muted" | "running" | "error" }>
	Link: ComponentType<{ label: string; href: string; tooltip: string | null }>
	PodcastEpisodePill: ComponentType<{ podcastEpisode: PodcastEpisodeSummary }>
	Pagination: ComponentType<{
		label: string
		pageNumber: number
		pageCount: number
		onOpenPage: (pageNumber: number) => void
	}>
}

// the fields of the page read that the Inspection log reads
type InspectionLogTopic = Pick<TopicResponse, "inspectionLog" | "inspectionRepository">

/**
 * An inspection Topic's Inspection log, in place of the Brew diary of a Topic that runs Scans: its Inspections newest first,
 * five to a page, each with when it started, whether it failed, "at" and the commit it read linked to GitHub, the
 * running line after the commit while it runs, and its podcast episode's film and audio pills. The app gives the
 * Binder button beside the title through notebookButton.
 */
export function InspectionLog({
	topic,
	notebookButton,
	elements: { Section, Card, Row, Text, Link, PodcastEpisodePill, Pagination },
}: {
	topic: InspectionLogTopic
	notebookButton: ReactNode
	elements: InspectionLogElements
}) {
	// the page shown and its rows
	const [pageNumber, setPageNumber] = useState(1)
	useVisitAction("visit_scan_history_opened", true, { kind: "inspection" })
	const inspectionLog = topic.inspectionLog ?? []
	const pageCount = Math.ceil(inspectionLog.length / INSPECTION_LOG_PAGE_SIZE)
	const pageEntries = inspectionLog.slice(
		(pageNumber - 1) * INSPECTION_LOG_PAGE_SIZE,
		pageNumber * INSPECTION_LOG_PAGE_SIZE,
	)
	return (
		<Section title={INSPECTION_LOG_COPY.title} titleAside={notebookButton}>
			<Card>
				{/* one row per Inspection on the page, a failure before its commit and the running line after it, or the
				line of a Topic with none */}
				{pageEntries.map((entry) => (
					<Row key={entry.id}>
						<Text tone="time" text={toScanTimestamp({ startedAt: entry.startedAt, finishedAt: null })} />
						{entry.status === "failed" && <Text tone="error" text={INSPECTION_LOG_COPY.failedLine} />}
						{topic.inspectionRepository && entry.commitSha && (
							<InspectionLogCommit
								topic={topic}
								commitSha={entry.commitSha}
								commitSubject={entry.commitSubject}
								Text={Text}
								Link={Link}
							/>
						)}
						{entry.readMode && <Text tone="muted" text={toInspectionReadLabel(entry)} />}
						{entry.coverage?.map((line) => (
							<Text key={line} tone="muted" text={line} />
						))}
						{entry.customerModelCents !== undefined && (
							<Text tone="muted" text={`Model cost ${toCentsLabel(entry.customerModelCents)}`} />
						)}
						{entry.isProviderPaused && <Text tone="error" text="Paused. Check your model connection in Account." />}
						{entry.status === "running" && !entry.isProviderPaused && (
							<Text tone="running" text={INSPECTION_LOG_COPY.runningLine} />
						)}
						{entry.podcastEpisode && <PodcastEpisodePill podcastEpisode={entry.podcastEpisode} />}
					</Row>
				))}
				{inspectionLog.length === 0 && <Text tone="muted" text={INSPECTION_LOG_COPY.emptyLine} />}
			</Card>

			{/* the page numbers under the card */}
			{pageCount > 1 && (
				<Pagination
					label={INSPECTION_LOG_COPY.paginationLabel}
					pageNumber={pageNumber}
					pageCount={pageCount}
					onOpenPage={setPageNumber}
				/>
			)}
		</Section>
	)
}

// "at" and the commit an Inspection read at 7 characters, linked to that commit on GitHub with its subject
function InspectionLogCommit({
	topic,
	commitSha,
	commitSubject,
	Text,
	Link,
}: {
	topic: InspectionLogTopic
	commitSha: string
	commitSubject: string | null | undefined
	Text: InspectionLogElements["Text"]
	Link: InspectionLogElements["Link"]
}) {
	if (!topic.inspectionRepository) {
		return null
	}
	const { commit } = toRepositoryLineParts({ ...topic.inspectionRepository, commitSha, commitSubject })
	return (
		commit && (
			<>
				<Text tone="muted" text="at" />
				<Link label={commit.label} href={commit.url} tooltip={commit.subject} />
			</>
		)
	)
}

import { toInspectionBadgeLabel } from "@carlnotes/contracts/inspectionKinds"
import { toInspectionReadmeBadgeLabel, toInspectionReadmeBadgePath } from "@carlnotes/contracts/inspectionReadmeBadges"
import { toInspectionScoreText } from "@carlnotes/contracts/inspectionReportCards"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { cn } from "@carlnotes/nightshift/classNames"
import { toInspectionReadmeBadgeSvg } from "@carlnotes/nightshift/inspectionReadmeBadge"
import { type ComponentType, useState } from "react"
import { useCopyFeedback } from "../hooks/useCopyFeedback"
import { FIX_PROMPT_COPY } from "../lib/fixPromptDialog"
import {
	INSPECTION_README_BADGE_FORMATS,
	type InspectionReadmeBadgeFormat,
	toInspectionReadmeBadgeFormats,
} from "../lib/inspectionReadmeBadge"
import { toTabClassName } from "../lib/tabClasses"
import type { FixPromptDialogElements } from "./FixPromptDialog"

export type InspectionReadmeBadgeElements = Pick<
	FixPromptDialogElements,
	"Frame" | "Tabs" | "Tab" | "Button" | "Row"
> & {
	Trigger: ComponentType<{ imageUrl: string; label: string; onPress: () => void }>
	Snippet: ComponentType<{ text: string }>
	copyToClipboard: (text: string) => Promise<boolean>
}

type InspectionReadmeBadgeProps = {
	topic: Pick<TopicResponse, "id" | "name" | "inspectionKind" | "visibility">
	elements: InspectionReadmeBadgeElements
	score: number | null | undefined
	gradedAt?: string
}

/**
 * Opens the README formats for the inspection badge.
 */
export function InspectionReadmeBadge({ topic, elements, score, gradedAt }: InspectionReadmeBadgeProps) {
	// offer the same badge formats for every Topic visibility
	const [isOpen, setIsOpen] = useState(false)
	const readmeBadgeLabel = toInspectionReadmeBadgeLabel(topic.inspectionKind)
	const inspectionKindName = toInspectionBadgeLabel(topic.inspectionKind)
	if (!readmeBadgeLabel || !inspectionKindName) {
		return null
	}

	// request an unknown score from the public endpoint and render a known score or pending locally
	const imageUrl =
		score === undefined
			? `${toInspectionReadmeBadgePath(topic.id)}${gradedAt ? `?gradedAt=${encodeURIComponent(gradedAt)}` : ""}`
			: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(toInspectionReadmeBadgeSvg(readmeBadgeLabel, score, toInspectionScoreText))}`
	const { Trigger } = elements
	return (
		<>
			<Trigger imageUrl={imageUrl} label={`Open ${inspectionKindName} badge options`} onPress={() => setIsOpen(true)} />
			{isOpen && (
				<InspectionReadmeBadgeDialog
					key={topic.id}
					description={
						topic.visibility === "public"
							? `Add a ${inspectionKindName} badge to your README.`
							: "Anyone with the badge URL can see the inspection type and score. The link includes the topic name. Opening the topic still requires access."
					}
					formats={toInspectionReadmeBadgeFormats(topic, readmeBadgeLabel)}
					elements={elements}
					onClose={() => setIsOpen(false)}
				/>
			)}
		</>
	)
}

function InspectionReadmeBadgeDialog({
	description,
	formats,
	elements,
	onClose,
}: {
	description: string
	formats: Record<InspectionReadmeBadgeFormat, string>
	elements: InspectionReadmeBadgeElements
	onClose: () => void
}) {
	// start each copy dialog on Markdown
	const [format, setFormat] = useState<InspectionReadmeBadgeFormat>("Markdown")
	const { Frame, Tabs, Tab, Snippet, Row, Button, copyToClipboard } = elements
	const { copiedLabel, markCopied } = useCopyFeedback()
	async function handleCopy(): Promise<void> {
		if (await copyToClipboard(formats[format])) {
			markCopied(format)
		}
	}

	return (
		<Frame title="README badge" description={description} onClose={onClose}>
			<Tabs label="Badge format">
				{INSPECTION_README_BADGE_FORMATS.map((name) => (
					<Tab
						key={name}
						label={name}
						isSelected={format === name}
						className={cn(toTabClassName(format === name), "px-1 sm:px-3")}
						onSelect={() => setFormat(name)}
					/>
				))}
			</Tabs>
			<Snippet text={formats[format]} />
			<Row
				end={
					<Button
						label={copiedLabel === format ? FIX_PROMPT_COPY.copiedAction : FIX_PROMPT_COPY.copyAction}
						onPress={() => void handleCopy()}
					/>
				}
			/>
		</Frame>
	)
}

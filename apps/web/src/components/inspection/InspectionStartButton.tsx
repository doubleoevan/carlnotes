import type { TopicResponse } from "@carlnotes/contracts/topics"
import {
	type InspectionStartButtonElements,
	type InspectionStartRequests,
	InspectionStartButton as SharedInspectionStartButton,
} from "@carlnotes/core/components/InspectionStartButton"
import { cn } from "@carlnotes/nightshift/classNames"
import { CirclePause } from "lucide-react"
import { toast } from "sonner"
import { IconButton } from "@/components/common/IconButton"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/primitives/dialog"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS, RAIL_ICON_INSET } from "@/lib/styleClasses"
import { InspectionModelSelect } from "./InspectionModelSelect"
import { INSPECTION_REPOSITORY_LINE_ELEMENTS } from "./InspectionRepositoryLine"
import { InspectionIcon } from "./inspectionIcon"

// the Brew button's highlighted look with the Health Code icon, and its shimmering running label with Brew's stop icon
const INSPECTION_START_BUTTON_ELEMENTS: InspectionStartButtonElements = {
	Repository: INSPECTION_REPOSITORY_LINE_ELEMENTS,
	AiModelSelect: InspectionModelSelect,
	Dialog: ({ title, description, isEstimating, children, payerNote, modelSelect, onClose, onConfirm }) => (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
				<DialogTitle>{title}</DialogTitle>
				<DialogDescription aria-live="polite" className="min-h-6">
					{isEstimating ? (
						<span className="coffee-loading shimmer-text inline-block font-semibold">{description}</span>
					) : (
						description
					)}
				</DialogDescription>
				<fieldset className="grid min-w-0 gap-2 empty:hidden" aria-label="Inspection type">
					{children}
				</fieldset>
				{payerNote && <p className="text-sm text-muted-foreground">{payerNote}</p>}
				<DialogFooter className="flex-wrap items-center">
					{modelSelect && <div className="mr-auto">{modelSelect}</div>}
					<div className="flex gap-2">
						<Button variant="ghost" onClick={onClose}>
							Cancel
						</Button>
						<Button
							className="disabled:pointer-events-auto disabled:cursor-not-allowed"
							disabled={!onConfirm}
							onClick={onConfirm}
						>
							Inspect
						</Button>
					</div>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	),
	Choice: ({ label, detail, cost, isSelected, onSelect }) => (
		<label
			className={cn(
				"flex items-start gap-3 rounded-lg border p-3 text-sm",
				isSelected ? "border-primary bg-primary/5" : "border-border",
				onSelect ? "cursor-pointer hover:bg-accent" : "cursor-not-allowed text-muted-foreground",
			)}
		>
			<input
				type="radio"
				name="inspection-scan"
				className="mt-1 size-4 shrink-0 cursor-pointer accent-primary disabled:cursor-not-allowed"
				checked={isSelected}
				disabled={!onSelect}
				onChange={onSelect}
			/>
			<span className="grid min-w-0 gap-1">
				<span className="font-semibold">{label}</span>
				<span className="text-muted-foreground">{detail}</span>
				{cost && (
					<span>
						<strong>{cost}</strong>
					</span>
				)}
			</span>
		</label>
	),
	Trigger: ({ label, onPress }) => (
		<button type="button" className={HIGHLIGHTED_PAGE_BUTTON_CLASS} onClick={onPress}>
			<InspectionIcon aria-hidden="true" className="size-4 w-6" />
			{label}
		</button>
	),
	Running: ({ label, stopLabel, onStop }) => (
		<div className={cn(RAIL_ICON_INSET, "flex h-9 items-center gap-1")}>
			<span className="shimmer-text text-base font-semibold sm:text-lg">{label}</span>
			{onStop && (
				<IconButton tooltip={stopLabel} onClick={onStop}>
					<CirclePause className="size-3.75" />
				</IconButton>
			)}
		</div>
	),
}

/**
 * The web's Inspect button at an inspection Topic's top right, in the action bar's slot for Brew, with a toast for a
 * refused or failed start or stop. A story gives its requests.
 */
export function InspectionStartButton({
	topic,
	requests,
	onReloadTopicPage,
}: {
	topic: Pick<TopicResponse, "id" | "canStartInspection" | "inspectionRepository" | "inspectionKind">
	requests?: InspectionStartRequests
	onReloadTopicPage: () => void | Promise<void>
}) {
	return (
		<SharedInspectionStartButton
			topic={topic}
			requests={requests}
			onReloadTopicPage={onReloadTopicPage}
			onWarning={(message) => toast.error(message)}
			elements={INSPECTION_START_BUTTON_ELEMENTS}
		/>
	)
}

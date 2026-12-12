import type { TopicDraftTeam } from "@carlnotes/contracts/topicPayloads"
import { TOPIC_NAME_CHARS } from "@carlnotes/contracts/topics"
import {
	type NewInspectionDialogElements,
	type NewInspectionRequests,
	NewInspectionDialog as SharedNewInspectionDialog,
} from "@carlnotes/core/components/NewInspectionDialog"
import type { NewInspectionState } from "@carlnotes/core/lib/newInspection"
import { cn } from "@carlnotes/nightshift/classNames"
import { useNavigate } from "@tanstack/react-router"
import { type ComponentProps, useEffect, useId } from "react"
import { toast } from "sonner"
import { FieldLabel } from "@/components/common/FieldLabel"
import { useFlashKey } from "@/components/common/FlashingCount"
import { MultiCombobox } from "@/components/common/MultiCombobox"
import { OrDivider } from "@/components/common/OrDivider"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/primitives/dialog"
import { Input } from "@/components/primitives/input"
import { Label } from "@/components/primitives/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/primitives/select"
import { Switch } from "@/components/primitives/switch"
import { TopicSharingFields } from "@/components/topic/EditTopicFields"
import { TagPicker } from "@/components/topic/TagPicker"
import { VisibilitySelect } from "@/components/topic/VisibilitySelect"
import { isSuggestionAcceptKey } from "@/lib/suggestionAcceptKey"
import { useTopicFeedReader } from "@/providers/TopicFeedProvider"
import { InspectionScheduleField } from "./InspectionScheduleField"
import { openInspectionUpsell } from "./inspectionUpsell"

/**
 * The new inspection dialog in a browser dialog: the repository url and its preview, then the edit form's fields but
 * the image, the workspaces table, and the create, with a toast for a write after the create that failed.
 */
export function NewInspectionDialog({
	initialTeam,
	initialState,
	requests,
	onCreated,
	onClose,
}: {
	initialTeam?: TopicDraftTeam
	initialState?: NewInspectionState
	requests?: NewInspectionRequests
	onCreated: (topicId: string) => void
	onClose: () => void
}) {
	const navigate = useNavigate()
	return (
		<SharedNewInspectionDialog
			initialTeam={initialTeam}
			initialState={initialState}
			requests={requests}
			onCreated={onCreated}
			onUpgrade={() => openInspectionUpsell(navigate)}
			onWarning={(message) => toast.error(message)}
			onClose={onClose}
			elements={NEW_INSPECTION_DIALOG_ELEMENTS}
		/>
	)
}

// the url field with its label, submitted with Enter. Right Arrow in the empty field fills in the fill text
function UrlField({
	label,
	placeholder,
	fillText,
	value,
	isDisabled,
	onChange,
	onSubmit,
}: ComponentProps<NewInspectionDialogElements["UrlField"]>) {
	const inputId = useId()
	return (
		<form
			className="flex flex-col gap-2"
			onSubmit={(event) => {
				event.preventDefault()
				onSubmit()
			}}
		>
			<Label htmlFor={inputId}>{label}</Label>
			<Input
				id={inputId}
				type="url"
				inputMode="url"
				autoComplete="off"
				placeholder={placeholder}
				value={value}
				disabled={isDisabled}
				onChange={(event) => onChange(event.target.value)}
				onKeyDown={(event) => {
					if (value === "" && isSuggestionAcceptKey(event)) {
						event.preventDefault()
						onChange(fillText)
					}
				}}
			/>
		</form>
	)
}

// the new Topic's title, which the create needs, with the edit form's label and input
function TitleField({ label, value, isDisabled, onChange }: ComponentProps<NewInspectionDialogElements["TitleField"]>) {
	const inputId = useId()
	return (
		<div>
			<FieldLabel htmlFor={inputId} isRequired>
				{label}
			</FieldLabel>
			<Input
				id={inputId}
				aria-required
				value={value}
				maxLength={TOPIC_NAME_CHARS}
				disabled={isDisabled}
				onChange={(event) => onChange(event.target.value)}
			/>
		</div>
	)
}

// the new Topic's tags in the edit form's tag picker, which suggests the tags of the user's feed
function TagsField({ label, tags, onChange }: ComponentProps<NewInspectionDialogElements["TagsField"]>) {
	const { knownTags } = useTopicFeedReader()
	return (
		<div>
			<FieldLabel>{label}</FieldLabel>
			<TagPicker tags={tags} knownTags={knownTags} canCreate onTagsChange={onChange} />
		</div>
	)
}

// each tone's text classes
const LINE_TONE_CLASSES = {
	muted: "text-sm text-muted-foreground",
	error: "text-sm text-destructive",
} as const

/**
 * The estimate: its label muted, and its price in bold, which flashes once each time it changes, as the visitors count
 * does.
 */
function InspectionEstimate({ label, priceText }: ComponentProps<NewInspectionDialogElements["Estimate"]>) {
	const flashKey = useFlashKey(priceText)
	return (
		<p className="text-muted-foreground text-sm">
			{label}{" "}
			<span
				key={flashKey}
				className={cn(
					"text-foreground inline-block rounded-full px-1.5 font-semibold tabular-nums",
					flashKey > 0 && "animate-count-flash",
				)}
			>
				{priceText}
			</span>
		</p>
	)
}

// the browser dialog, the kind's dropdown as its description, the standard label, input, and buttons, a table of the
// workspaces with a switch on each, and the schedule and visibility fields the Topic's edit form shows
export const NEW_INSPECTION_DIALOG_ELEMENTS: NewInspectionDialogElements = {
	Alternative: OrDivider,
	RepositorySelect: ({ label, ...props }) => {
		// Repositories load after the dialog opens. Leave focus alone if the reader has moved on.
		const inputId = useId()
		useEffect(() => {
			const trigger = document.getElementById(inputId)
			if (trigger?.closest('[role="dialog"]')?.querySelector("[data-inspection-kind]:focus")) {
				trigger.focus()
			}
		}, [inputId])
		return (
			<div className="grid min-w-0 gap-2">
				<Label htmlFor={inputId} className="sr-only">
					{label}
				</Label>
				{/* Touch browsers can hide the keyboard focus ring after the picker loads. */}
				<MultiCombobox
					id={inputId}
					isSingleSelect
					triggerClassName="outline-none focus:border-ring focus:ring-ring/50 focus:ring-[3px]"
					{...props}
				/>
			</div>
		)
	},
	connectGithub: async () => {
		window.location.assign("/topics?inspect=connect")
	},
	Frame: ({ title, description, onClose, children }) => (
		<Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
			<DialogContent className="flex max-h-[90dvh] flex-col gap-3 overflow-y-auto sm:max-w-lg">
				<DialogTitle>{title}</DialogTitle>
				{description && <DialogDescription>{description}</DialogDescription>}
				{children}
			</DialogContent>
		</Dialog>
	),
	KindLine: ({ start, end, label, value, options, onChange }) => (
		<DialogDescription asChild>
			<div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
				<span>{start}</span>
				<Select value={value} onValueChange={onChange}>
					<SelectTrigger data-inspection-kind size="sm" aria-label={label} className="text-foreground">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{options.map((inspectionKindOption) => (
							<SelectItem
								key={inspectionKindOption.value}
								value={inspectionKindOption.value}
								disabled={inspectionKindOption.isDisabled}
							>
								{inspectionKindOption.label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<span>{end}</span>
			</div>
		</DialogDescription>
	),
	AiModelSelect: ({ label, description, value, options, isDisabled, onChange }) => (
		<div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
			{/* keep the restriction beside its label when the picker wraps */}
			<div className="flex items-center gap-2 text-sm">
				<span className="shrink-0 text-muted-foreground">{label}</span>
				{description && <span className="text-link">{description}</span>}
			</div>
			<Select value={value} disabled={isDisabled} onValueChange={onChange}>
				<SelectTrigger size="sm" aria-label={label} aria-description={description}>
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{options.map((inspectionModelOption) => (
						<SelectItem
							key={inspectionModelOption.value}
							value={inspectionModelOption.value}
							disabled={inspectionModelOption.isDisabled}
						>
							{inspectionModelOption.label}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</div>
	),
	UrlField,
	Button: ({ label, onPress, isDisabled, variant }) => (
		<Button variant={variant} disabled={isDisabled} onClick={onPress}>
			{label}
		</Button>
	),
	Line: ({ text, tone }) => (
		<p role={tone === "error" ? "alert" : undefined} className={cn(LINE_TONE_CLASSES[tone], "break-words")}>
			{text}
		</p>
	),
	Estimate: InspectionEstimate,
	Row: ({ start, end }) => (
		<div className="flex items-baseline justify-between gap-3">
			{start}
			<div className="ml-auto shrink-0">{end}</div>
		</div>
	),
	ModuleTable: ({ title, workspaceLabel, sizeLabel, pickLabel, children }) => (
		<div>
			<FieldLabel>{title}</FieldLabel>
			<table className="w-full text-sm tabular-nums">
				<thead className="text-muted-foreground text-xs">
					<tr>
						<th className="py-1 text-left font-normal">{workspaceLabel}</th>
						<th className="py-1 pl-3 text-right font-normal">{sizeLabel}</th>
						<th className="py-1 pl-3 font-normal">
							<span className="sr-only">{pickLabel}</span>
						</th>
					</tr>
				</thead>
				<tbody>{children}</tbody>
			</table>
		</div>
	),
	ModuleRow: ({ label, isPath, sizeText, isPicked, isDisabled, onToggle }) => (
		<tr className="border-border border-t">
			<td className={cn("py-1.5 break-all", isPath && "font-mono")}>{label}</td>
			<td className="text-muted-foreground py-1.5 pl-3 text-right whitespace-nowrap">{sizeText}</td>
			<td className="py-1.5 pl-3 text-right">
				<Switch checked={isPicked} disabled={isDisabled} onCheckedChange={onToggle} aria-label={label} />
			</td>
		</tr>
	),
	ScheduleField: InspectionScheduleField,
	VisibilityField: VisibilitySelect,
	TitleField,
	TagsField,
	SharingField: TopicSharingFields,
	Actions: ({ children }) => <DialogFooter className="mt-2 flex-col-reverse sm:flex-row">{children}</DialogFooter>,
}

import {
	FIX_PROMPT_MODEL_TABLE_COPY,
	type FixPrompt,
	type FixPromptExport,
	type FixPromptFormat,
	type FixPromptModelLine,
	toAlphabeticalFixPromptModelLines,
	toFixPromptCommitLine,
	toFixPromptModelText,
} from "@carlnotes/contracts/fixPrompts"
import { type ComponentType, type ReactNode, useState } from "react"
import { useCopyFeedback } from "../hooks/useCopyFeedback"
import {
	type FixPromptExportRequests,
	type FixPromptRequests,
	useFixPrompt,
	useFixPromptExport,
} from "../hooks/useFixPrompt"
import type { DashboardSelectProps } from "../lib/dashboardCharts"
import {
	FIX_PROMPT_COPY,
	FIX_PROMPT_DIALOG_TABS,
	FIX_PROMPT_EXPORT_COPY,
	FIX_PROMPT_TAB_VALUE,
	type FixPromptDialogState,
	type FixPromptDialogTab,
	type FixPromptExportDialogState,
	toFixPromptExportCountLine,
	toFixPromptFormatChoices,
	toFixPromptText,
} from "../lib/fixPromptDialog"
import { toTabClassName } from "../lib/tabClasses"
import { useVisitAction, visitAction } from "../lib/visitActions"
import type { TableColumn } from "./DataTable"
import type { FixPromptExportScope } from "./FixPromptButton"

// each app's frame, tab row, button, lines, Fix Prompt text, model table, a row of controls, and the format select
export type FixPromptDialogElements = {
	Frame: ComponentType<{ title: string; description: string; onClose: () => void; children: ReactNode }>
	Tabs: ComponentType<{ label: string; children: ReactNode }>
	Tab: ComponentType<{ label: string; className: string; isSelected: boolean; onSelect: () => void }>
	// a button, highlighted unless plain
	Button: ComponentType<{ label: string; onPress: () => void; isPlain?: boolean }>
	// a line of text: muted for a note, error for a failed read, with a commit's subject as its tooltip on the web if
	// given
	Line: ComponentType<{ text: string; tone: "muted" | "error"; tooltip?: string | null }>
	FixPromptText: ComponentType<{ label: string; text: string }>
	// the model table under its heading, with each app's table of these columns and one row per model line
	ModelSection: ComponentType<{ label: string; className: string; children: ReactNode }>
	ModelTable: ComponentType<{
		columns: TableColumn<FixPromptModelLine>[]
		modelLines: FixPromptModelLine[]
		getRowId: (modelLine: FixPromptModelLine) => string
	}>
	// a row with its start at the left and its end at the right, which wraps on a narrow screen and keeps to the right
	Row: ComponentType<{ start?: ReactNode; end?: ReactNode }>
	Select: ComponentType<DashboardSelectProps>
}

// the elements of the Fix Prompt without the dialog's frame and tab row, as a finding's popup shows it
export type FixPromptPanelElements = Omit<FixPromptDialogElements, "Frame" | "Tabs" | "Tab">

// the elements of the export dialog, which has no tab row and no format select
type FixPromptExportDialogElements = Omit<FixPromptDialogElements, "Tabs" | "Tab" | "Select">

// the dialog's props: the Topic and the Inspection Finding, the tabs, the state and requests a story gives it, each
// app's clipboard, the close, and each app's elements
type FixPromptDialogProps = {
	topicId: string
	inspectionFindingId: string
	tabs?: FixPromptDialogTab[]
	initialState?: FixPromptDialogState
	requests?: FixPromptRequests
	copyToClipboard: (text: string) => Promise<boolean>
	onClose: () => void
	elements: FixPromptDialogElements
}

/**
 * The Fix Prompt dialog: a tab row drawn from the tabs given, shown once there are two, and the Prompt tab, which shows
 * the Fix Prompt as soon as its read returns. Reading it costs nothing, and a close sends nothing.
 */
export function FixPromptDialog({
	topicId,
	inspectionFindingId,
	tabs = FIX_PROMPT_DIALOG_TABS,
	initialState,
	requests,
	copyToClipboard,
	onClose,
	elements,
}: FixPromptDialogProps) {
	// the tab shown
	const [selectedTabValue, setSelectedTabValue] = useState(FIX_PROMPT_TAB_VALUE)
	const { Frame, Tabs, Tab } = elements
	return (
		<Frame title={FIX_PROMPT_COPY.title} description={FIX_PROMPT_COPY.description} onClose={onClose}>
			{/* the tab row, one tab for each entry, absent while the Prompt tab is the only one */}
			{tabs.length > 1 && (
				<Tabs label={FIX_PROMPT_COPY.tabsLabel}>
					{tabs.map((tab) => (
						<Tab
							key={tab.value}
							label={tab.label}
							className={toTabClassName(tab.value === selectedTabValue)}
							isSelected={tab.value === selectedTabValue}
							onSelect={() => setSelectedTabValue(tab.value)}
						/>
					))}
				</Tabs>
			)}

			{/* the Prompt tab's parts */}
			{selectedTabValue === FIX_PROMPT_TAB_VALUE && (
				<FixPromptPanel
					topicId={topicId}
					inspectionFindingId={inspectionFindingId}
					initialState={initialState}
					requests={requests}
					copyToClipboard={copyToClipboard}
					isCommitLineShown
					elements={elements}
				/>
			)}
		</Frame>
	)
}

/**
 * One Inspection Finding's Fix Prompt without the dialog's frame, as the dialog's Prompt tab and a finding's popup show
 * it: the line while it is read, the line if the read failed, or the Fix Prompt. A popup's finding buttons sit at the
 * bottom right. The dialog shows the commit line, which a popup leaves to the finding's metadata line.
 */
export function FixPromptPanel({
	topicId,
	inspectionFindingId,
	initialState,
	requests,
	copyToClipboard,
	findingActions,
	isCommitLineShown = false,
	elements,
}: Omit<FixPromptDialogProps, "tabs" | "onClose" | "elements"> & {
	findingActions?: ReactNode
	isCommitLineShown?: boolean
	elements: FixPromptPanelElements
}) {
	// the Fix Prompt as the read returns it
	const dialogState = useFixPrompt({ topicId, inspectionFindingId, initialState, requests })
	const { Line } = elements
	return (
		<>
			{/* the line while the Fix Prompt is read, the line if the read failed, or the Fix Prompt */}
			{dialogState.status === "loading" && <Line tone="muted" text={FIX_PROMPT_COPY.loadingLine} />}
			{dialogState.status === "unreadable" && <Line tone="error" text={FIX_PROMPT_COPY.unreadableLine} />}
			{dialogState.status === "ready" && (
				<FixPromptParts
					fixPrompt={dialogState.fixPrompt}
					copyToClipboard={copyToClipboard}
					isCommitLineShown={isCommitLineShown}
					elements={elements}
				/>
			)}

			{/* The feedback field uses the full width above the issue buttons. */}
			{findingActions}
		</>
	)
}

// a Fix Prompt, which costs nothing to show, in order: the commit line if shown, the format select at the left of a row
// with the highlighted copy control at its right, the text, and the model table, absent if there are no model lines
function FixPromptParts({
	fixPrompt,
	copyToClipboard,
	isCommitLineShown,
	elements: { Line, Button, FixPromptText, ModelSection, ModelTable, Row, Select },
}: {
	fixPrompt: FixPrompt
	copyToClipboard: (text: string) => Promise<boolean>
	isCommitLineShown: boolean
	elements: FixPromptPanelElements
}) {
	// the format chosen, the first offered at first, and the copy's confirmation
	const fixPromptFormatChoices = toFixPromptFormatChoices(fixPrompt)
	const [fixPromptFormat, setFixPromptFormat] = useState<FixPromptFormat>(
		fixPromptFormatChoices[0]?.value ?? "agentPrompt",
	)
	const { copiedLabel, markCopied } = useCopyFeedback()
	useVisitAction("visit_fix_prompt_opened", true)
	const fixPromptText = toFixPromptText(fixPrompt, fixPromptFormat)
	const selectedPromptFormat = fixPrompt.formats.find((promptFormat) => promptFormat.format === fixPromptFormat)

	// keep a format the select offers, which every choice is
	const handleFormatChange = (formatValue: string): void => {
		const formatChoice = fixPromptFormatChoices.find((promptFormatChoice) => promptFormatChoice.value === formatValue)
		if (formatChoice) {
			setFixPromptFormat(formatChoice.value)
		}
	}

	// copy the chosen format's text alone, and confirm a copy the clipboard accepted
	const handleCopy = async (): Promise<void> => {
		if (await copyToClipboard(fixPromptText)) {
			visitAction("visit_fix_prompt_copied", { format: fixPromptFormat })
			markCopied(fixPromptFormat)
		}
	}
	return (
		<>
			{/* the commit line if shown, then the format select at the left, absent if one format is offered, with the copy
			control at the right, then the text */}
			{isCommitLineShown && (
				<Line tone="muted" text={toFixPromptCommitLine(fixPrompt.commitSha)} tooltip={fixPrompt.commitSubject} />
			)}
			<Row
				start={
					fixPromptFormatChoices.length > 1 && (
						<Select
							label={FIX_PROMPT_COPY.formatLabel}
							value={fixPromptFormat}
							choices={fixPromptFormatChoices}
							onChange={handleFormatChange}
						/>
					)
				}
				end={
					<Button
						label={copiedLabel ? FIX_PROMPT_COPY.copiedAction : FIX_PROMPT_COPY.copyAction}
						onPress={() => void handleCopy()}
					/>
				}
			/>
			{selectedPromptFormat?.rule &&
				selectedPromptFormat.sweep &&
				(
					[
						["Rule", selectedPromptFormat.rule],
						["Sweep", selectedPromptFormat.sweep],
					] as const
				).map(([promptPartName, promptPartText]) => (
					<Button
						key={promptPartName}
						label={copiedLabel === promptPartName ? `${promptPartName} copied` : `Copy ${promptPartName}`}
						onPress={async () => {
							if (await copyToClipboard(promptPartText)) {
								visitAction("visit_fix_prompt_copied", { format: fixPromptFormat, part: promptPartName })
								markCopied(promptPartName)
							}
						}}
					/>
				))}
			<FixPromptText label={FIX_PROMPT_COPY.textLabel} text={fixPromptText} />

			<FixPromptModelTable modelLines={fixPrompt.modelLines} ModelSection={ModelSection} ModelTable={ModelTable} />
		</>
	)
}

// the export dialog's props: the Topic and the export's scope, the export's file name, the state and requests a story
// gives it, each app's clipboard, its save of the text with the save's label, the close, and each app's elements
type FixPromptExportDialogProps = FixPromptExportScope & {
	topicId: string
	fileName: string
	initialState?: FixPromptExportDialogState
	requests?: FixPromptExportRequests
	copyToClipboard: (text: string) => Promise<boolean>
	saveLabel: string
	saveText: (options: { text: string; fileName: string }) => void
	onClose: () => void
	elements: FixPromptExportDialogElements
}

/**
 * The export dialog: one agent prompt that works through every issue the issues list shows, the most severe first, as
 * soon as its read returns. Reading it costs nothing, and a close sends nothing.
 */
export function FixPromptExportDialog({
	topicId,
	statuses,
	subject,
	order,
	isInspected,
	packageNameSearch,
	packageChangeFilters,
	initialState,
	requests,
	onClose,
	elements,
	...exportPartsProps
}: FixPromptExportDialogProps) {
	// the export's scope, which must name every field of the scope type so that none is left out of the read, and the
	// export as the read returns it
	const scope = { statuses, subject, order, isInspected, packageNameSearch, packageChangeFilters } satisfies Record<
		keyof FixPromptExportScope,
		unknown
	>
	const dialogState = useFixPromptExport({ topicId, ...scope, initialState, requests })
	const { Frame, Line } = elements
	return (
		<Frame title={FIX_PROMPT_EXPORT_COPY.title} description={FIX_PROMPT_EXPORT_COPY.description} onClose={onClose}>
			{/* the line while the export is read, the line if the read failed, or the export */}
			{dialogState.status === "loading" && <Line tone="muted" text={FIX_PROMPT_EXPORT_COPY.loadingLine} />}
			{dialogState.status === "unreadable" && <Line tone="error" text={FIX_PROMPT_EXPORT_COPY.unreadableLine} />}
			{dialogState.status === "ready" && (
				<FixPromptExportParts fixPromptExport={dialogState.fixPromptExport} elements={elements} {...exportPartsProps} />
			)}
		</Frame>
	)
}

// the export, in order: its count line at the left of a row with the plain save control and the highlighted copy
// control at its right, the text, and the model table. an export of no fix group shows its line alone
function FixPromptExportParts({
	fixPromptExport: { issueCount: fixGroupCount, text, modelLines },
	fileName,
	copyToClipboard,
	saveLabel,
	saveText,
	elements: { Line, Button, FixPromptText, ModelSection, ModelTable, Row },
}: Pick<FixPromptExportDialogProps, "fileName" | "copyToClipboard" | "saveLabel" | "saveText" | "elements"> & {
	fixPromptExport: FixPromptExport
}) {
	// the copy's confirmation
	const { copiedLabel, markCopied } = useCopyFeedback()
	if (fixGroupCount === 0) {
		return <Line tone="muted" text={FIX_PROMPT_EXPORT_COPY.emptyLine} />
	}

	// copy the text, and confirm a copy the clipboard accepted
	const handleCopy = async (): Promise<void> => {
		if (await copyToClipboard(text)) {
			visitAction("visit_fix_prompt_copied", { part: "export", fixGroupCount })
			markCopied(FIX_PROMPT_EXPORT_COPY.textLabel)
		}
	}
	return (
		<>
			<Row
				start={<Line tone="muted" text={toFixPromptExportCountLine(fixGroupCount)} />}
				end={
					<>
						<Button label={saveLabel} isPlain onPress={() => saveText({ text, fileName })} />
						<Button
							label={copiedLabel ? FIX_PROMPT_COPY.copiedAction : FIX_PROMPT_COPY.copyAction}
							onPress={() => void handleCopy()}
						/>
					</>
				}
			/>
			<FixPromptText label={FIX_PROMPT_EXPORT_COPY.textLabel} text={text} />
			<FixPromptModelTable modelLines={modelLines} ModelSection={ModelSection} ModelTable={ModelTable} />
		</>
	)
}

// the model table, alphabetically, absent if there is no model line
function FixPromptModelTable({
	ModelSection,
	modelLines,
	ModelTable,
}: {
	modelLines: FixPromptModelLine[]
	ModelSection: FixPromptDialogElements["ModelSection"]
	ModelTable: FixPromptDialogElements["ModelTable"]
}) {
	if (modelLines.length === 0) {
		return null
	}
	return (
		<ModelSection label={FIX_PROMPT_COPY.agentLabel} className="py-0">
			<ModelTable
				columns={FIX_PROMPT_MODEL_COLUMNS}
				modelLines={toAlphabeticalFixPromptModelLines(modelLines)}
				getRowId={toModelLineId}
			/>
		</ModelSection>
	)
}

// the model table's columns, which no header sorts because the rows are alphabetical
const FIX_PROMPT_MODEL_COLUMNS: TableColumn<FixPromptModelLine>[] = [
	{
		key: "codingAgent",
		label: FIX_PROMPT_MODEL_TABLE_COPY.codingAgentLabel,
		width: 120,
		isSortable: false,
		render: (modelLine) => modelLine.codingAgent,
	},
	{
		key: "model",
		label: FIX_PROMPT_MODEL_TABLE_COPY.modelLabel,
		width: 200,
		isSortable: false,
		render: toFixPromptModelText,
	},
	{
		key: "effort",
		label: FIX_PROMPT_MODEL_TABLE_COPY.effortLabel,
		width: 144,
		isSortable: false,
		render: (modelLine) => modelLine.modelEffortName,
	},
]

// a model line's row id: its coding agent, model, and effort
function toModelLineId({ codingAgent, modelName, modelEffortName }: FixPromptModelLine): string {
	return `${codingAgent}/${modelName}/${modelEffortName}`
}

import {
	readInstalledRepositories,
	sendInspectionCreate,
	sendInspectionPreview,
} from "@carlnotes/client/inspectionClient"
import { sendUserInvite } from "@carlnotes/client/topicClient"
import type { DayOfWeek, Visibility, WeekOfMonth } from "@carlnotes/contracts/enums"
import type {
	InspectionCreatePayload,
	InspectionCreateRefusalResponse,
	InspectionCreateResponse,
	InspectionPreviewPayload,
	InspectionPreviewResponse,
} from "@carlnotes/contracts/inspections"
import { FREE_QUALITY_ALLOWANCE_IN_USE, toInspectionConversionText } from "@carlnotes/contracts/inspections"
import type { InspectionFrequency } from "@carlnotes/contracts/plans"
import type { TopicDraftTeam } from "@carlnotes/contracts/topicPayloads"
import { type ComponentType, type ReactNode, useRef, useState } from "react"
import { type TopicTeamField, useTopicTeamChoice } from "../hooks/useTopicTeamChoice"
import {
	canCreateInspection,
	DEFAULT_NEW_INSPECTION_SETTINGS,
	EMPTY_NEW_INSPECTION,
	INSPECTION_KIND_OPTIONS,
	NEW_INSPECTION_COPY,
	type NewInspectionSettings,
	type NewInspectionState,
	toInspectionCreatePayload,
	toInspectionPreviewPayload,
	toInspectionRefusalLine,
	toNewInspectionTopicName,
	toPickerModules,
	toPickerTotal,
	withInspectionPreviewResult,
	withRepositoryUrl,
	withToggledModule,
} from "../lib/newInspection"
import { InspectionFundingChoice } from "./InspectionFundingChoice"
import { InspectionRepositoryPicker } from "./InspectionRepositoryPicker"
import { InspectionWorkspacesSection } from "./InspectionWorkspacesSection"
import { NewInspectionTopicFields } from "./NewInspectionTopicFields"

// each app's frame, kind line, url field, buttons, lines, row, workspaces table and its rows, title, tags, schedule,
// visibility, and Teams and invites fields
export type NewInspectionDialogElements = {
	connectGithub?: () => Promise<void>
	Alternative: ComponentType<{ label: string }>
	RepositorySelect: ComponentType<{
		label: string
		placeholder: string
		options: { label: string; value: string }[]
		values: string[]
		onUpdateValues: (values: string[]) => void
		isDisabled: boolean
		emptyLabel: string
	}>
	// the frame's description is the line under its title, which the kind line takes in the new inspection dialog
	Frame: ComponentType<{ title: string; description?: string; onClose: () => void; children: ReactNode }>
	// the selected kind within the introductory sentence
	KindLine: ComponentType<{
		start: string
		end: string
		label: string
		value: string
		onChange: (inspectionKind: string) => void
		options: typeof INSPECTION_KIND_OPTIONS
	}>
	// the url field. Right Arrow on the web, or a swipe right in the app, fills an empty field with the fill text
	UrlField: ComponentType<{
		label: string
		placeholder: string
		fillText: string
		value: string
		isDisabled: boolean
		onChange: (value: string) => void
		onSubmit: () => void
	}>
	Button: ComponentType<{ label: string; onPress: () => void; isDisabled?: boolean; variant?: "default" | "outline" }>
	// a line of text: muted for a note, error for a refusal
	Line: ComponentType<{ text: string; tone: "muted" | "error" }>
	// the estimate: its muted label, as "About" or "Minimum", and its price in bold, which flashes once each time it changes
	Estimate: ComponentType<{ label: string; priceText: string }>
	// a row with its start at the left and its end at the right
	Row: ComponentType<{ start?: ReactNode; end?: ReactNode }>
	// the workspaces table under its title, with its Workspace and Size columns and the switches' column
	ModuleTable: ComponentType<{
		title: string
		workspaceLabel: string
		sizeLabel: string
		pickLabel: string
		children: ReactNode
	}>
	// a module's row: its label, a path or "Everything else", and its size
	ModuleRow: ComponentType<{
		label: string
		isPath: boolean
		sizeText: string
		isPicked: boolean
		isDisabled: boolean
		onToggle: () => void
	}>
	// The owner's plan sets the frequency. Monthly schedules also choose a week.
	ScheduleField: ComponentType<{
		frequency?: InspectionFrequency
		scheduledTime: string
		scheduledDayOfWeek: DayOfWeek
		scheduledWeekOfMonth: WeekOfMonth
		isDisabled: boolean
		onScheduledTimeChange: (scheduledTime: string) => void
		onScheduledDayOfWeekChange: (scheduledDayOfWeek: DayOfWeek) => void
		onScheduledWeekOfMonthChange: (scheduledWeekOfMonth: WeekOfMonth) => void
	}>
	VisibilityField: ComponentType<{
		visibility: Visibility
		isDisabled: boolean
		onChange: (visibility: Visibility) => void
	}>
	// the new Topic's title, which the create needs, and its tags, as the Topic's edit form shows them
	TitleField: ComponentType<{ label: string; value: string; isDisabled: boolean; onChange: (value: string) => void }>
	TagsField: ComponentType<{ label: string; tags: string[]; onChange: (tags: string[]) => void }>
	// the Teams and the invites of a Topic that is not private, as the Topic's edit form shows them
	SharingField: ComponentType<{
		teamField: TopicTeamField
		emailInvites: string[]
		usernameInvites: string[]
		onEmailInvitesChange: (emailInvites: string[]) => void
		onUsernameInvitesChange: (usernameInvites: string[]) => void
	}>
	Actions: ComponentType<{ children: ReactNode }>
}

// the preview and the create, which a story replaces
export type NewInspectionRequests = {
	readInstalledRepositories: typeof readInstalledRepositories
	sendInspectionPreview: (
		payload: InspectionPreviewPayload,
	) => Promise<InspectionPreviewResponse | InspectionCreateRefusalResponse>
	sendInspectionCreate: (
		payload: InspectionCreatePayload,
	) => Promise<InspectionCreateResponse | InspectionCreateRefusalResponse>
}

// The live dialog loads installations before the preview and creation requests.
const API_REQUESTS: NewInspectionRequests = { readInstalledRepositories, sendInspectionPreview, sendInspectionCreate }

// what a request that failed for any other reason shows: the line that says to try again
const UNKNOWN_REFUSAL: InspectionCreateRefusalResponse = { refusal: "unknown" }

/** Preview the repository and funding choice before the owner confirms creation or conversion. */
export function NewInspectionDialog({
	initialTeam,
	initialState = EMPTY_NEW_INSPECTION,
	canCreatePaidInspection = true,
	requests = API_REQUESTS,
	onCreated,
	onWarning,
	onClose,
	elements,
}: {
	// the Team a team page's chooser presets, which the create puts the Topic on
	initialTeam?: TopicDraftTeam
	initialState?: NewInspectionState
	canCreatePaidInspection?: boolean
	requests?: NewInspectionRequests
	onCreated: (topicId: string) => void
	// a write after the create that failed, such as an invite, which leaves the created Topic in place
	onWarning: (message: string) => void
	onClose: () => void
	elements: NewInspectionDialogElements
}) {
	// the dialog's state, the new Topic's fields, its Teams, the request under way, and the latest preview's number, so
	// an older answer is dropped
	const [state, setState] = useState<NewInspectionState>(
		canCreatePaidInspection
			? initialState
			: { ...initialState, inspectionKind: "quality", usesFreePublicInspectionAllowance: true },
	)
	const [settings, setSettings] = useState<NewInspectionSettings>(DEFAULT_NEW_INSPECTION_SETTINGS)
	const topicTeam = useTopicTeamChoice(undefined, initialTeam)
	const [pendingAction, setPendingAction] = useState<"previewInspection" | "createInspectionTopic" | null>(null)
	const inspectionPreviewNumberRef = useRef(0)
	const { Frame, KindLine, UrlField, Button, Line, Estimate, Row, ModuleTable, ModuleRow, Actions } = elements

	// preview the url with the picks given, and keep the answer only if no later preview started
	const previewInspection = async (previewedState: NewInspectionState): Promise<void> => {
		const inspectionPreviewNumber = ++inspectionPreviewNumberRef.current
		setPendingAction("previewInspection")
		try {
			const result = await requests
				.sendInspectionPreview(toInspectionPreviewPayload(previewedState))
				.catch(() => UNKNOWN_REFUSAL)
			if (inspectionPreviewNumber === inspectionPreviewNumberRef.current) {
				setState(withInspectionPreviewResult(previewedState, result))
			}
		} finally {
			if (inspectionPreviewNumber === inspectionPreviewNumberRef.current) {
				setPendingAction(null)
			}
		}
	}

	// a pick or an unpick previews again with the new picks
	const handleToggleModule = (path: string): void => {
		const toggledState = withToggledModule(state, path)
		setState(toggledState)
		void previewInspection(toggledState)
	}

	// a Topic that is not private sends its invites and joins the Teams picked, as the edit form's save does. a failure
	// of either is a warning, because the Topic is created
	const shareCreatedTopic = async (topicId: string): Promise<void> => {
		if (state.isPrivateRepository || settings.visibility === "private") {
			return
		}
		const addresses = [
			...settings.emailInvites.map((email) => ({ email, label: email })),
			...settings.usernameInvites.map((username) => ({ username, label: `@${username}` })),
		]
		for (const { label, ...address } of addresses) {
			const rejection = await sendUserInvite({ topicId }, address).catch(() => "failed")
			if (rejection) {
				onWarning(`The invite to ${label} didn't go through.`)
			}
		}
		await topicTeam
			.assignTopicTeam(topicId)
			.catch((error: unknown) => onWarning(error instanceof Error ? error.message : "The topic's teams didn't save."))
	}

	// the create, with the title, the tags, the visibility, the schedule, and the Team preset if any, then its invites
	// and Teams. a refusal shows in place and keeps the url
	const createInspectionTopic = async (): Promise<void> => {
		setPendingAction("createInspectionTopic")
		try {
			const result = await requests
				.sendInspectionCreate(toInspectionCreatePayload({ state, settings, initialTeam }))
				.catch(() => UNKNOWN_REFUSAL)
			if ("refusal" in result) {
				setState(withInspectionPreviewResult(state, result))
				return
			}
			if (!state.inspectionPreview?.conversionTopicId) {
				await shareCreatedTopic(result.topicId)
			}
			onCreated(result.topicId)
		} finally {
			setPendingAction(null)
		}
	}

	// what the dialog shows: the picker's modules and total, the title, and whether a request is under way
	const pickerModules = toPickerModules(state)
	const pickerTotal = toPickerTotal(state)
	const topicName = toNewInspectionTopicName(state, settings)
	const isBusy = pendingAction !== null
	const isCreating = pendingAction === "createInspectionTopic"
	return (
		<Frame title={NEW_INSPECTION_COPY.title} onClose={onClose}>
			<KindLine
				start={NEW_INSPECTION_COPY.kindLineStart}
				end={NEW_INSPECTION_COPY.kindLineEnd}
				label={NEW_INSPECTION_COPY.kindLabel}
				value={state.inspectionKind ?? "performance"}
				onChange={(value) => {
					if (
						isBusy ||
						(value !== "performance" && value !== "quality") ||
						(!canCreatePaidInspection && value === "performance")
					) {
						return
					}
					setState({
						...withRepositoryUrl(state.repositoryUrl),
						inspectionKind: value,
						githubGrantId: state.githubGrantId,
						isPrivateRepository: state.isPrivateRepository,
					})
				}}
				options={INSPECTION_KIND_OPTIONS.map((option) => ({
					...option,
					isDisabled: option.isDisabled || (!canCreatePaidInspection && option.value === "performance"),
				}))}
			/>
			<InspectionFundingChoice
				state={state}
				onChange={setState}
				canCreatePaidInspection={canCreatePaidInspection}
				isBusy={isBusy}
				elements={elements}
			/>
			{canCreatePaidInspection && (
				<InspectionRepositoryPicker
					loadRepositories={requests.readInstalledRepositories}
					selectedGrantId={state.githubGrantId}
					elements={elements}
					isBusy={isBusy}
					onWarning={onWarning}
					onPick={(repository) => {
						const selected = {
							...withRepositoryUrl(`https://github.com/${repository.fullName}`),
							githubGrantId: repository.id,
							inspectionKind: state.inspectionKind,
							isPrivateRepository: repository.isPrivate,
						}
						setSettings(DEFAULT_NEW_INSPECTION_SETTINGS)
						setState(selected)
						void previewInspection(selected)
					}}
				/>
			)}
			<UrlField
				label={NEW_INSPECTION_COPY.urlLabel}
				placeholder={NEW_INSPECTION_COPY.urlPlaceholder}
				fillText={NEW_INSPECTION_COPY.urlFillText}
				value={state.repositoryUrl}
				isDisabled={isBusy}
				onChange={(repositoryUrl) =>
					setState({
						...withRepositoryUrl(repositoryUrl),
						inspectionKind: state.inspectionKind,
						usesFreePublicInspectionAllowance: state.usesFreePublicInspectionAllowance,
					})
				}
				onSubmit={() => void previewInspection(state)}
			/>
			{state.refusal && <Line tone="error" text={refusalLine(state)} />}

			{/* the new Topic's fields, once a preview came back */}
			{state.inspectionPreview?.conversionTopicId ? (
				<Line tone="muted" text={toInspectionConversionText(state.inspectionPreview.frequency)} />
			) : (
				state.inspectionPreview && (
					<NewInspectionTopicFields
						frequency={state.inspectionPreview.frequency}
						isPrivateRepository={state.isPrivateRepository}
						topicName={topicName}
						settings={settings}
						topicTeam={topicTeam}
						initialTeam={initialTeam}
						isDisabled={isCreating}
						onSettingsChange={setSettings}
						elements={elements}
					/>
				)
			)}

			{/* each workspace with its size and its switch, listed for every repository, and under the table the estimate
			    of what is picked with its size against the limit at the right */}
			{pickerModules.length > 0 && (
				<InspectionWorkspacesSection
					workspaces={{
						modules: pickerModules,
						modulePaths: state.modulePaths,
						pickTotal: pickerTotal,
						estimateCents: state.inspectionPreview?.usesFreePublicInspectionAllowance
							? null
							: (state.inspectionPreview?.estimateCents ?? null),
						isPending: false,
						errorLine: null,
						togglePath: handleToggleModule,
					}}
					isDisabled={isCreating}
					elements={{ Line, Estimate, Row, ModuleTable, ModuleRow }}
				/>
			)}

			{/* Estimate cost until the repository has been read, then Cancel and Start inspection */}
			<Actions>
				{state.inspectionPreview ? (
					<>
						<Button
							variant="outline"
							label={NEW_INSPECTION_COPY.cancelAction}
							isDisabled={isCreating}
							onPress={onClose}
						/>
						<Button
							label={startLabel(state, isCreating)}
							isDisabled={isBusy || !canCreateInspection(state, settings)}
							onPress={() => void createInspectionTopic()}
						/>
					</>
				) : (
					<Button
						label={
							pendingAction === "previewInspection"
								? NEW_INSPECTION_COPY.previewingInspectionAction
								: NEW_INSPECTION_COPY.previewInspectionAction
						}
						isDisabled={isBusy || !state.repositoryUrl.trim()}
						onPress={() => void previewInspection(state)}
					/>
				)}
			</Actions>
		</Frame>
	)
}

function startLabel(state: NewInspectionState, isCreating: boolean): string {
	if (isCreating) {
		return NEW_INSPECTION_COPY.startingInspectionAction
	}
	return state.inspectionPreview?.conversionTopicId
		? "Switch to paid and start"
		: NEW_INSPECTION_COPY.startInspectionAction
}

// An occupied allowance has its own explanation on every plan.
function refusalLine(state: NewInspectionState): string {
	if (!state.refusal) {
		return ""
	}
	return state.refusal.refusal === "overRepositoryLimit" &&
		state.inspectionKind === "quality" &&
		!state.githubGrantId &&
		state.usesFreePublicInspectionAllowance !== false
		? FREE_QUALITY_ALLOWANCE_IN_USE
		: toInspectionRefusalLine(state.refusal)
}

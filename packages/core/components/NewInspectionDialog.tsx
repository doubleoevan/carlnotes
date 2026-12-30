import {
	readInstalledRepositories,
	sendInspectionCreate,
	sendInspectionPreview,
} from "@carlnotes/client/inspectionClient"
import { sendUserInvite } from "@carlnotes/client/topicClient"
import type { Visibility } from "@carlnotes/contracts/enums"
import { SECURITY_MODEL_UNAVAILABLE_LINE } from "@carlnotes/contracts/inspectionProviders"
import type {
	InspectionCreatePayload,
	InspectionCreateRefusalResponse,
	InspectionCreateResponse,
	InspectionPreviewResponse,
} from "@carlnotes/contracts/inspections"
import type { TopicDraftTeam } from "@carlnotes/contracts/topicPayloads"
import { type ComponentType, type ReactNode, useRef, useState } from "react"
import { type TopicTeamField, useTopicTeamChoice } from "../hooks/useTopicTeamChoice"
import { canChooseInspectionModel, toInspectionModelField, withInspectionModel } from "../lib/inspectionModelOptions"
import type { InspectionScheduleFieldProps } from "../lib/inspectionScheduleField"
import {
	canCreateInspection,
	DEFAULT_NEW_INSPECTION_SETTINGS,
	EMPTY_NEW_INSPECTION,
	INSPECTION_KIND_OPTIONS,
	isCustomerSecurityRefusal,
	NEW_INSPECTION_COPY,
	type NewInspectionSettings,
	type NewInspectionState,
	toCustomerModelLine,
	toInspectionCreatePayload,
	toInspectionPreviewPayload,
	toInspectionRefusalLine,
	toNewInspectionTopicName,
	toPickableInspectionKindOptions,
	withInspectionKind,
	withInspectionPreviewResult,
	withRepositoryUrl,
	withSecurityModelUnavailable,
} from "../lib/newInspection"
import { toPickerModules, toPickerTotal, withToggledModule } from "../lib/newInspectionModules"
import { useVisitAction } from "../lib/visitActions"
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
	AiModelSelect: ComponentType<
		ReturnType<typeof toInspectionModelField> & {
			label: string
			isDisabled: boolean
			onChange: (value: string) => void
		}
	>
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
	// the estimate: its muted label, as "Estimated", and its price in bold, which flashes once each time it changes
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
	ScheduleField: ComponentType<InspectionScheduleFieldProps>
	VisibilityField: ComponentType<{
		visibility: Visibility
		isInspection: true
		isPrivateRepository?: boolean
		isSecurityInspection: boolean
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
	inspectionKindOptions: typeof INSPECTION_KIND_OPTIONS
	readInstalledRepositories: typeof readInstalledRepositories
	readInspectionPreview: (
		state: NewInspectionState,
	) => Promise<InspectionPreviewResponse | InspectionCreateRefusalResponse>
	sendInspectionCreate: (
		payload: InspectionCreatePayload,
	) => Promise<InspectionCreateResponse | InspectionCreateRefusalResponse>
}

// The live dialog loads installations before the preview and creation requests.
const API_REQUESTS: NewInspectionRequests = {
	inspectionKindOptions: INSPECTION_KIND_OPTIONS,
	readInstalledRepositories,
	readInspectionPreview: (state) => sendInspectionPreview(toInspectionPreviewPayload(state)),
	sendInspectionCreate,
}

// what a request that failed for any other reason shows: the line that says to try again
const UNKNOWN_REFUSAL: InspectionCreateRefusalResponse = { refusal: "unknown" }

export function NewInspectionDialog({
	initialTeam,
	initialState = EMPTY_NEW_INSPECTION,
	requests = API_REQUESTS,
	onCreated,
	onUpgrade,
	onWarning,
	onClose,
	elements,
}: {
	// the Team a team page's chooser presets, which the create puts the Topic on
	initialTeam?: TopicDraftTeam
	initialState?: NewInspectionState
	requests?: NewInspectionRequests
	onCreated: (topicId: string) => void
	onUpgrade: () => void
	// a toast for a failed write after the create, which leaves the created Topic in place, a failed GitHub connection,
	// or Security refused for an own key without Claude Opus
	onWarning: (message: string) => void
	onClose: () => void
	elements: NewInspectionDialogElements
}) {
	// the dialog's state, the kinds the owner may pick, the new Topic's fields, its Teams, the request under way, and the
	// latest preview's number, so an older result is dropped
	const [state, setState] = useState<NewInspectionState>(initialState)
	const { inspectionKind = "performance" } = state
	const inspectionKindOptions = toPickableInspectionKindOptions(requests.inspectionKindOptions, state)
	const aiModelField = toInspectionModelField(state)
	const [settings, setSettings] = useState<NewInspectionSettings>(DEFAULT_NEW_INSPECTION_SETTINGS)
	const topicTeam = useTopicTeamChoice(undefined, initialTeam)
	const [pendingAction, setPendingAction] = useState<"previewInspection" | "createInspectionTopic" | null>(null)
	const inspectionPreviewNumberRef = useRef(0)
	const { Frame, KindLine, AiModelSelect, UrlField, Button, Line, Estimate, Row, ModuleTable, ModuleRow, Actions } =
		elements

	// preview the url with the picks given, and keep the answer only if no later preview started
	const previewInspection = async (previewedState: NewInspectionState): Promise<void> => {
		const inspectionPreviewNumber = ++inspectionPreviewNumberRef.current
		setPendingAction("previewInspection")
		try {
			const result = await requests.readInspectionPreview(previewedState).catch(() => UNKNOWN_REFUSAL)
			if (inspectionPreviewNumber === inspectionPreviewNumberRef.current) {
				showInspectionResult(previewedState, result)
			}
		} finally {
			if (inspectionPreviewNumber === inspectionPreviewNumberRef.current) {
				setPendingAction(null)
			}
		}
	}

	// a result's preview, or its refusal in place. Security refused for an own key without Claude Opus instead toasts
	// why, turns Security off, and previews Performance in its place
	const showInspectionResult = (
		requestedState: NewInspectionState,
		inspectionPreviewResult: InspectionPreviewResponse | InspectionCreateRefusalResponse,
	): void => {
		if (!isCustomerSecurityRefusal(requestedState, inspectionPreviewResult)) {
			setState(withInspectionPreviewResult(requestedState, inspectionPreviewResult))
			return
		}
		onWarning(SECURITY_MODEL_UNAVAILABLE_LINE)
		const performanceState = withSecurityModelUnavailable(requestedState)
		setSettings((currentSettings) => ({ ...currentSettings, scheduledFrequency: undefined }))
		setState(performanceState)
		void previewInspection(performanceState)
	}

	// a pick or an unpick previews again with the new picks
	const handleToggleModule = (path: string): void => {
		const toggledState = withToggledModule(state, path)
		setState(toggledState)
		void previewInspection(toggledState)
	}

	// a Topic that is not private sends its invites and joins the Teams picked, as the edit form's save does. a failure
	// of either is a warning, because the Topic is created
	const shareCreatedTopic = async (topicId: string, visibility: Visibility | undefined): Promise<void> => {
		if (!visibility || visibility === "private") {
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
			const payload = toInspectionCreatePayload({ state, settings, initialTeam })
			const result = await requests.sendInspectionCreate(payload).catch(() => UNKNOWN_REFUSAL)
			if ("refusal" in result) {
				// The server checks the current plan on Start, even if it changed during setup.
				if (result.refusal === "planWithoutInspections") {
					onClose()
					onUpgrade()
					return
				}
				showInspectionResult(state, result)
				return
			}
			await shareCreatedTopic(result.topicId, payload.visibility)
			onCreated(result.topicId)
		} finally {
			// a preview that the refusal started stays under way
			setPendingAction((currentPendingAction) =>
				currentPendingAction === "createInspectionTopic" ? null : currentPendingAction,
			)
		}
	}

	// what the dialog shows: the picker's modules and total, the title, and whether a request is under way
	const pickerModules = toPickerModules(state)
	const pickerTotal = toPickerTotal(state)
	const topicName = toNewInspectionTopicName(state, settings)
	const isPreviewing = pendingAction === "previewInspection"
	const validPreview = state.refusal ? null : state.inspectionPreview
	useInspectionEstimateVisit(isPreviewing, validPreview?.estimateCents)
	const isBusy = pendingAction !== null
	const isCreating = pendingAction === "createInspectionTopic"
	return (
		<Frame title={NEW_INSPECTION_COPY.title} onClose={onClose}>
			<KindLine
				start={NEW_INSPECTION_COPY.kindLineStart}
				end={NEW_INSPECTION_COPY.kindLineEnd}
				label={NEW_INSPECTION_COPY.kindLabel}
				value={inspectionKind}
				onChange={(value) => {
					// Only a kind enabled in this picker can replace the current selection.
					const selectedInspectionKindOption = inspectionKindOptions.find(
						(inspectionKindOption) => inspectionKindOption.value === value && !inspectionKindOption.isDisabled,
					)
					if (isCreating || !selectedInspectionKindOption || selectedInspectionKindOption.value === inspectionKind) {
						return
					}
					// Refresh in place once the owner has requested a preview. The latest response wins.
					const selectedInspectionState = withInspectionKind(state, selectedInspectionKindOption.value)
					setSettings((current) => ({ ...current, scheduledFrequency: undefined }))
					setState(selectedInspectionState)
					if (state.inspectionPreview || state.refusal || pendingAction === "previewInspection") {
						void previewInspection(selectedInspectionState)
					}
				}}
				options={inspectionKindOptions}
			/>
			<InspectionRepositoryPicker
				loadRepositories={requests.readInstalledRepositories}
				selectedGrantId={state.githubGrantId}
				elements={elements}
				isBusy={isBusy}
				onWarning={onWarning}
				onPick={(repository) => {
					const selectedInspectionState = {
						...withRepositoryUrl(`https://github.com/${repository.fullName}`, state),
						githubGrantId: repository.id,
						isPrivateRepository: repository.isPrivate,
					}
					setSettings(DEFAULT_NEW_INSPECTION_SETTINGS)
					setState(selectedInspectionState)
					void previewInspection(selectedInspectionState)
				}}
			/>
			<UrlField
				label={NEW_INSPECTION_COPY.urlLabel}
				placeholder={NEW_INSPECTION_COPY.urlPlaceholder}
				fillText={NEW_INSPECTION_COPY.urlFillText}
				value={state.repositoryUrl}
				isDisabled={isBusy}
				onChange={(repositoryUrl) => setState(withRepositoryUrl(repositoryUrl, state))}
				onSubmit={() => void previewInspection(state)}
			/>
			{!isPreviewing && state.refusal && <Line tone="error" text={toInspectionRefusalLine(state.refusal)} />}

			{/* the new Topic's fields, once a preview came back */}
			{state.inspectionPreview && (
				<NewInspectionTopicFields
					canScheduleWeekly={state.inspectionPreview.canScheduleWeekly}
					frequency={state.inspectionPreview.frequency}
					isPrivateRepository={state.isPrivateRepository}
					inspectionKind={inspectionKind}
					topicName={topicName}
					settings={settings}
					topicTeam={topicTeam}
					initialTeam={initialTeam}
					isDisabled={isCreating}
					onSettingsChange={setSettings}
					elements={elements}
				/>
			)}

			{/* each workspace with its size and its switch, listed for every repository, and under the table the estimate
			    of what is picked with its size against the limit at the right */}
			{(pickerModules.length > 0 || validPreview) && (
				<InspectionWorkspacesSection
					workspaces={{
						modules: pickerModules,
						modulePaths: state.modulePaths,
						pickTotal: pickerTotal,
						overBudgetCents: validPreview?.overBudgetCents,
						estimateLowCents: validPreview?.estimateLowCents,
						estimateHighCents: validPreview?.estimateHighCents,
						estimateCents: isPreviewing ? null : (validPreview?.estimateCents ?? null),
						isPending: isPreviewing,
						errorLine: null,
						togglePath: handleToggleModule,
					}}
					isDisabled={isCreating}
					elements={{ Line, Estimate, Row, ModuleTable, ModuleRow }}
				/>
			)}

			{/* A lower-cost model may fit the remaining budget. */}
			{canChooseInspectionModel(state) && (
				<AiModelSelect
					label={NEW_INSPECTION_COPY.aiModelLabel}
					{...aiModelField}
					isDisabled={isBusy}
					onChange={(value) => {
						// Refresh the Budget reminder with the selected model's price.
						const selectedInspectionModelOption = aiModelField.options.find(
							(inspectionModelOption) => inspectionModelOption.value === value && !inspectionModelOption.isDisabled,
						)
						if (
							!selectedInspectionModelOption ||
							isBusy ||
							selectedInspectionModelOption.value === aiModelField.value
						) {
							return
						}
						const selectedInspectionState = withInspectionModel(state, selectedInspectionModelOption.value)
						setState(selectedInspectionState)
						void previewInspection(selectedInspectionState)
					}}
				/>
			)}

			{/* an own key names the Claude Opus model a Security inspection runs on */}
			<CustomerModelLine customerModelId={validPreview?.customerModelId} Line={Line} />

			{/* Estimate cost until the repository has been read, then Cancel and Start inspection */}
			<Actions>
				{validPreview ? (
					<>
						<Button
							variant="outline"
							label={NEW_INSPECTION_COPY.cancelAction}
							isDisabled={isCreating}
							onPress={onClose}
						/>
						<Button
							label={
								isCreating ? NEW_INSPECTION_COPY.startingInspectionAction : NEW_INSPECTION_COPY.startInspectionAction
							}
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

// the line that names an own key's model, if the preview names one
function CustomerModelLine({
	customerModelId,
	Line,
}: {
	customerModelId: string | undefined
	Line: NewInspectionDialogElements["Line"]
}) {
	return customerModelId ? <Line tone="muted" text={toCustomerModelLine(customerModelId)} /> : null
}

function useInspectionEstimateVisit(isEstimatePending: boolean, estimatedCostCents?: number | null): void {
	useVisitAction("visit_inspection_estimate_shown", isEstimatePending ? null : estimatedCostCents)
}

// Share the new Inspection dialog’s choices, estimates and refusal messages across web and mobile.

import { toDeviceTimeZone } from "@carlnotes/client/deviceTimeZone"
import {
	type DayOfWeek,
	type InspectionKind,
	isInspectionEnabled,
	type ReleasedInspectionModel,
	type Visibility,
	type WeekOfMonth,
} from "@carlnotes/contracts/enums"
import { SECURITY_INSPECTION_MODEL, SECURITY_MODEL_UNAVAILABLE_LINE } from "@carlnotes/contracts/inspectionProviders"
import type { InspectionRepositoryLineData } from "@carlnotes/contracts/inspectionRepositories"
import {
	INSPECTABLE_FILE_SIZE_LIMIT_BYTES,
	INSPECTION_KIND_NAMES,
	INSPECTION_RESERVATION_REFUSAL,
	INSPECTION_SIZE_LIMIT_BYTES,
	INSPECTION_START_UNAVAILABLE,
	type InspectionCreatePayload,
	type InspectionCreateRefusalResponse,
	type InspectionPreviewPayload,
	type InspectionPreviewResponse,
	ROOT_MODULE_PATH,
	SECURITY_VISIBILITY_REFUSAL,
	toInspectionVisibility,
	toMegabyteText,
} from "@carlnotes/contracts/inspections"
import { toInspectionTopicName } from "@carlnotes/contracts/topics"
import { toCentsLabel } from "./labels"
import { inspectionAvailabilitySuffix } from "./planCards"

// the dialog's words
export const NEW_INSPECTION_COPY = {
	privateVisibility: "Private repos can’t have public inspections.",
	publicVisibility: "Only public repos can have public inspections.",
	securityVisibilityNotice: SECURITY_VISIBILITY_REFUSAL,
	securityAiModelNotice: "Security models are restricted.",
	title: "Health Code Inspection",
	kindLineStart: "Carl checks the",
	kindLineEnd: "for your GitHub repository",
	kindLabel: "Inspection kind",
	aiModelLabel: "AI model",
	choiceLabel: "Inspection",
	enterpriseLine: "Upgrade to Enterprise to start an inspection.",
	urlLabel: "Enter a GitHub repository",
	urlPlaceholder: "https://github.com/owner/name",
	urlFillText: "https://github.com/",
	previewInspectionAction: "Estimate cost",
	cancelAction: "Cancel",
	pickerTitle: "Workspaces",
	workspaceColumn: "Workspace",
	sizeColumn: "Size",
	pickColumn: "Inspect",
	rootModuleLabel: "Everything else",
	pickerOverLimit: "Carl reads what fits and lists skipped files.",
	titleLabel: "Title",
	tagsLabel: "Tags",
	estimateLabel: "Estimate:",
	startInspectionAction: "Start inspection",
	startingInspectionAction: "Starting…",
	previewingInspectionAction: "Reading the repository…",
	teamLine: "It goes on this team:",
} as const

type InspectionKindOption = { value: InspectionKind; label: string; isDisabled: boolean }

export type InspectionShareRepository = Pick<InspectionRepositoryLineData, "isVisibilityLocked" | "isPrivateRepository">

/**
 * Returns the reason a share menu cannot offer to make an Inspection public.
 */
export function toInspectionShareRestriction(
	repository: InspectionShareRepository | null | undefined,
): string | undefined {
	if (repository?.isVisibilityLocked) {
		return "This inspection stays private."
	}
	return repository?.isPrivateRepository ? NEW_INSPECTION_COPY.privateVisibility : undefined
}

/**
 * Returns the kinds the picker lists. Security shows "Security (soon)" and can't be picked until its flag turns on, and
 * a paused kind stays visible while the rollout switch limits new starts.
 */
export function toInspectionKindOptions(isSecurityEnabled = isInspectionEnabled("security")): InspectionKindOption[] {
	return [
		{ value: "performance", label: INSPECTION_KIND_NAMES.performance, isDisabled: false },
		{ value: "quality", label: INSPECTION_KIND_NAMES.quality, isDisabled: !isInspectionEnabled("quality") },
		{
			value: "security",
			label: INSPECTION_KIND_NAMES.security + inspectionAvailabilitySuffix("security", isSecurityEnabled),
			isDisabled: !isSecurityEnabled,
		},
		{ value: "upgrades", label: INSPECTION_KIND_NAMES.upgrades, isDisabled: !isInspectionEnabled("upgrades") },
	]
}

// the kinds the live picker lists
export const INSPECTION_KIND_OPTIONS = toInspectionKindOptions()

/**
 * Returns the picker's kinds, with Security turned off under its own name once the own key turned out to have no Claude
 * Opus model.
 */
export function toPickableInspectionKindOptions(
	inspectionKindOptions: InspectionKindOption[],
	{ isSecurityModelUnavailable }: NewInspectionState,
): InspectionKindOption[] {
	return inspectionKindOptions.map((inspectionKindOption) =>
		isSecurityModelUnavailable && inspectionKindOption.value === "security"
			? { ...inspectionKindOption, isDisabled: true }
			: inspectionKindOption,
	)
}

/**
 * Returns the line that names the own-key model a Security inspection runs on.
 */
export function toCustomerModelLine(customerModelId: string): string {
	return `Carl reads with ${customerModelId} on your account.`
}

/**
 * Explains the active visibility restriction alongside the picker on web and mobile.
 */
export function toInspectionVisibilityMessage(isPrivateRepository = false, isSecurityInspection = false): string {
	if (isSecurityInspection) {
		return NEW_INSPECTION_COPY.securityVisibilityNotice
	}
	return isPrivateRepository ? NEW_INSPECTION_COPY.privateVisibility : NEW_INSPECTION_COPY.publicVisibility
}

// what each refusal of a preview or a create says, in place in the dialog
const REFUSAL_LINES: Record<Exclude<InspectionCreateRefusalResponse["refusal"], "short">, string> = {
	notGitHubRepositoryUrl: "That isn't a GitHub repository url. Paste one like https://github.com/owner/name.",
	notFound: "Carl couldn't find that repository on GitHub.",
	notPublic: "Enter a public GitHub repository URL or connect GitHub to choose a private repository.",
	archived: "That repository is archived, so there's nothing new to inspect.",
	planWithoutInspections: NEW_INSPECTION_COPY.enterpriseLine,
	overRepositoryLimit: "You already inspect as many repositories as your plan allows.",
	duplicate: "You already have this kind of inspection for this repository.",
	overTopicLimit: "You're at your topic limit. Delete a topic to make room.",
	overSizeLimit: `Carl reads up to ${toMegabyteText(INSPECTION_SIZE_LIMIT_BYTES)}. You can choose workspaces.`,
	unsupportedStack: `Choose a JavaScript, TypeScript, Vue, Svelte, Go, Python, Rust, Java, Kotlin, PHP, C#, Ruby or Swift workspace with a package.json, go.mod, pyproject.toml, Pipfile, requirements file, Cargo.toml, pom.xml, build.gradle, build.gradle.kts, composer.json, .csproj, Gemfile, .gemspec, Package.swift or Podfile no larger than ${INSPECTABLE_FILE_SIZE_LIMIT_BYTES / 1000} KB. Swift also accepts project.pbxproj up to 4 MB or project.xcproj up to 2 MB.`,
	unknownModulePath: "A picked workspace is no longer in the repository. Get a new cost estimate.",
	overTreeLimit: "Carl couldn’t read the repository. Try again or select workspaces.",
	budgetSpent: "This month's budget is spent. Inspections come back on the 1st.",
	paused: INSPECTION_START_UNAVAILABLE,
	securityModelUnavailable: SECURITY_MODEL_UNAVAILABLE_LINE,
	unknown: "Carl couldn't start that inspection. Try again.",
}

/**
 * Returns the line a refusal shows in the dialog. A refusal for a short budget names the cents short.
 */
export function toInspectionRefusalLine({
	refusal,
	shortCents,
	unsupportedWorkspaces,
}: Pick<InspectionCreateRefusalResponse, "refusal" | "shortCents" | "unsupportedWorkspaces">): string {
	// the workspaces to leave out, and the cents short
	if (refusal === "unsupportedStack" && unsupportedWorkspaces?.length) {
		return `Leave out ${unsupportedWorkspaces.map(toModuleLabel).join(", ")}. ${REFUSAL_LINES.unsupportedStack}`
	}

	// a short budget names how short it is
	if (refusal === "short") {
		return shortCents
			? `This month's budget is short by ${toCentsLabel(shortCents)} for this inspection.`
			: INSPECTION_RESERVATION_REFUSAL
	}

	// every other refusal's own line
	return REFUSAL_LINES[refusal]
}

/**
 * Labels the selected Inspection’s estimate.
 */
export function toInspectionEstimateLabel(_estimateCents: number): string {
	return NEW_INSPECTION_COPY.estimateLabel
}

/**
 * Returns a module's label in the picker: its path, or "Everything else" for the root module.
 */
export function toModuleLabel(modulePath: string): string {
	return modulePath === ROOT_MODULE_PATH ? NEW_INSPECTION_COPY.rootModuleLabel : modulePath
}

// the dialog's state: the url typed, the latest preview or refusal, and the module paths picked. a story starts the
// dialog in any of them
export type NewInspectionState = {
	inspectionModel?: ReleasedInspectionModel
	inspectionKind?: InspectionKind
	githubGrantId?: string
	isPrivateRepository?: boolean

	// an own key with no Claude Opus model, which turns Security off in the picker until the dialog closes
	isSecurityModelUnavailable?: boolean

	// the url and what its latest preview returned
	repositoryUrl: string
	inspectionPreview: InspectionPreviewResponse | null
	refusal: InspectionCreateRefusalResponse | null
	modulePaths: string[]
}

// the dialog before anything is typed
export const EMPTY_NEW_INSPECTION: NewInspectionState = {
	repositoryUrl: "",
	inspectionPreview: null,
	refusal: null,
	modulePaths: [],
}

// the new inspection Topic's title, tags, visibility, schedule, and invites to send after creation
export type NewInspectionSettings = {
	// the title typed, or null for the preview's default title
	name: string | null
	tags: string[]
	emailInvites: string[]
	usernameInvites: string[]
	visibility: Visibility

	// the inspection defaults to monthly unless the owner chooses weekly
	scheduledFrequency?: InspectionCreatePayload["scheduledFrequency"]
	scheduledTime: string
	scheduledDayOfWeek: DayOfWeek
	scheduledWeekOfMonth: WeekOfMonth
}

// An invite-only Topic with the default title, the Health Code tag, and no invites, inspected on the first Monday of each
// month at 9:00 UTC
export const DEFAULT_NEW_INSPECTION_SETTINGS: NewInspectionSettings = {
	name: null,
	tags: ["Health Code"],
	emailInvites: [],
	usernameInvites: [],
	visibility: toInspectionVisibility(),
	scheduledTime: "09:00",
	scheduledDayOfWeek: "monday",
	scheduledWeekOfMonth: "first",
}

/**
 * Returns the state with a new url, which drops the preview, the refusal, and the picks of the url before it. It keeps
 * the kind picked and whether the customer model key lacks Claude Opus.
 */
export function withRepositoryUrl(
	repositoryUrl: string,
	{ inspectionKind, isSecurityModelUnavailable }: Partial<NewInspectionState> = {},
): NewInspectionState {
	return {
		...EMPTY_NEW_INSPECTION,
		repositoryUrl,
		...(inspectionKind ? { inspectionKind } : {}),
		...(isSecurityModelUnavailable ? { isSecurityModelUnavailable } : {}),
	}
}

/**
 * Returns the state after a preview or a create answers: its preview, or its refusal shown in place. A refusal for the
 * size limit comes with the modules, so the dialog lists them for a pick that fits.
 */
export function withInspectionPreviewResult(
	state: NewInspectionState,
	result: InspectionPreviewResponse | InspectionCreateRefusalResponse,
): NewInspectionState {
	if ("refusal" in result) {
		// A rejected refresh keeps the form open but can never authorize a start.
		return { ...state, refusal: result }
	}
	return {
		...state,
		...(result.isPrivateRepository ? { isPrivateRepository: true } : {}),
		...(result.isUsingCustomerModel ? { inspectionModel: undefined } : {}),
		inspectionPreview: result,
		refusal: null,
	}
}

/**
 * Keep the repository and selection while the new type’s estimate is being checked.
 */
export function withInspectionKind(
	newInspectionState: NewInspectionState,
	inspectionKind: InspectionKind,
): NewInspectionState {
	const { inspectionPreview } = newInspectionState
	return {
		...newInspectionState,
		inspectionKind,
		inspectionPreview: inspectionPreview && {
			...inspectionPreview,
			topicName: toInspectionTopicName(inspectionPreview, inspectionKind),
		},
	}
}

/**
 * Returns whether a Security preview or create was refused because the own key has no Claude Opus model.
 */
export function isCustomerSecurityRefusal(
	newInspectionState: NewInspectionState,
	inspectionPreviewResult: InspectionPreviewResponse | InspectionCreateRefusalResponse,
): boolean {
	return (
		newInspectionState.inspectionKind === "security" &&
		"refusal" in inspectionPreviewResult &&
		inspectionPreviewResult.refusal === "securityModelUnavailable" &&
		!!inspectionPreviewResult.isUsingCustomerModel
	)
}

/**
 * Returns the state after an own key without Claude Opus refused Security. Security is off in the picker, and
 * Performance takes its place with the url and the picks kept, which the dialog previews again.
 */
export function withSecurityModelUnavailable(newInspectionState: NewInspectionState): NewInspectionState {
	return { ...withInspectionKind(newInspectionState, "performance"), isSecurityModelUnavailable: true, refusal: null }
}

/**
 * Checks whether the state has a preview with no refusal and the new Topic has a name.
 */
export function canCreateInspection(
	state: NewInspectionState,
	settings: NewInspectionSettings = DEFAULT_NEW_INSPECTION_SETTINGS,
): boolean {
	// a preview with no refusal, a pick under the limit, and a title
	return (
		state.inspectionPreview !== null && state.refusal === null && !!toNewInspectionTopicName(state, settings).trim()
	)
}

/**
 * Returns the title the new inspection Topic gets: the title typed, or the preview's default title.
 */
export function toNewInspectionTopicName(state: NewInspectionState, settings: NewInspectionSettings): string {
	return settings.name ?? state.inspectionPreview?.topicName ?? ""
}

/**
 * Returns the create's request: the preview's, the title if one was typed, the tags, the visibility, the schedule, and
 * a Team the Topic joins as it is created, which only a private Topic sends, because a Topic that is not private
 * joins the Teams picked once it exists.
 */
export function toInspectionCreatePayload({
	state,
	settings,
	initialTeam,
}: {
	state: NewInspectionState
	settings: NewInspectionSettings
	initialTeam: { teamId: string } | undefined
}): InspectionCreatePayload {
	// the visibility, which a private repository or a Security inspection keeps off public, and a private Topic's Team
	const { name, tags, scheduledTime, scheduledDayOfWeek, scheduledWeekOfMonth } = settings
	const inspectionTopicVisibility = toInspectionVisibility({
		visibility: settings.visibility,
		isPrivateRepository: state.isPrivateRepository,
		inspectionKind: state.inspectionKind,
	})
	const teamId = inspectionTopicVisibility === "private" ? initialTeam?.teamId : undefined

	// the preview's request with the confirmed estimate, then the new Topic's fields
	return {
		...toInspectionPreviewPayload(state),
		...(state.inspectionPreview?.commitSha
			? {
					expectedInspectionPayer: state.inspectionPreview.isUsingCustomerModel ? "customer" : "platform",
					expectedCommitSha: state.inspectionPreview.commitSha,
					expectedEstimateCents: state.inspectionPreview.estimateCents,
				}
			: {}),
		...(name === null ? {} : { name: name.trim() }),
		...{ tags, visibility: inspectionTopicVisibility, scheduledTime, scheduledDayOfWeek, scheduledWeekOfMonth },
		// the schedule reads in the time zone of the device that set it
		scheduledTimeZone: toDeviceTimeZone(),
		...(state.inspectionPreview?.canScheduleWeekly && settings.scheduledFrequency
			? { scheduledFrequency: settings.scheduledFrequency }
			: {}),
		...(teamId ? { teamId } : {}),
	}
}

/**
 * Preserves the selected kind and modules for preview and confirmation. A Security inspection asks for Claude Opus, and
 * every other kind asks for the owner's model.
 */
export function toInspectionPreviewPayload({
	inspectionKind = "performance",
	inspectionModel: chosenInspectionModel,
	githubGrantId,
	repositoryUrl,
	modulePaths,
}: NewInspectionState): InspectionPreviewPayload {
	const inspectionModel = inspectionKind === "security" ? SECURITY_INSPECTION_MODEL : chosenInspectionModel
	return {
		repositoryUrl: repositoryUrl.trim(),
		...(githubGrantId ? { githubGrantId } : {}),
		...(inspectionModel ? { inspectionModel } : {}),
		inspectionKind,
		...(modulePaths.length ? { modulePaths } : {}),
	}
}

// Round only the displayed bounds. The Budget and confirmation still use the original cents.
export function inspectionPriceText({
	estimateCents,
	estimateLowCents,
	estimateHighCents,
}: {
	estimateCents: number
	estimateLowCents?: number
	estimateHighCents?: number
}) {
	const dollars = (cents: number) => `$${Math.round(cents / 100).toLocaleString("en-US")}`
	if (estimateLowCents === undefined || estimateHighCents === undefined || estimateHighCents - estimateLowCents < 500) {
		return dollars(estimateCents)
	}
	return `between ${dollars(estimateLowCents)} and ${dollars(estimateHighCents)}`
}

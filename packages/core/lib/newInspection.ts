// the new inspection dialog's words and rules, the same on the web and in the app: its copy, the inspection kinds it
// lists, each refusal's line, the inspection estimate as "About $24.30" with its label, "Minimum" at the least an
// inspection is estimated at, the module picker's running total against the size limit, and the visibility and
// schedule a new inspection Topic starts with

import {
	type DayOfWeek,
	isAdminRole,
	isInspectionEnabled,
	plans,
	type Visibility,
	type WeekOfMonth,
} from "@carlnotes/contracts/enums"
import {
	DAILY_INSPECTION_PAUSE,
	INSPECTION_KIND_NAMES,
	INSPECTION_SIZE_LIMIT_BYTES,
	INSPECTION_START_UNAVAILABLE,
	type InspectionCreatePayload,
	type InspectionCreateRefusalResponse,
	type InspectionPreviewPayload,
	type InspectionPreviewResponse,
	MIN_INSPECTION_ESTIMATE_CENTS,
	MONTHLY_INSPECTION_PAUSE,
	type RepositoryModule,
	ROOT_MODULE_PATH,
	toInspectionSizeText,
	toMegabyteText,
} from "@carlnotes/contracts/inspections"
import { canOwnInspectionTopics, type Plan } from "@carlnotes/contracts/plans"
import { toInspectionTopicLabel } from "./inspectionTopicPage"
import { toCentsLabel } from "./labels"

// the dialog's words
export const NEW_INSPECTION_COPY = {
	title: "Health Code Inspection",
	kindLineStart: "Carl audits the",
	kindLineEnd: "for your GitHub repository.",
	kindLabel: "Inspection kind",
	choiceLabel: "Inspection",
	enterpriseLine: "Paid inspections require an Enterprise plan.",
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
	pickerOverLimit: "Pick workspaces that fit within the size limit.",
	titleLabel: "Title",
	tagsLabel: "Tags",
	estimateLabel: "About",
	minimumEstimateLabel: "Minimum",
	startInspectionAction: "Start inspection",
	startingInspectionAction: "Starting…",
	previewingInspectionAction: "Reading the repository…",
	teamLine: "It goes on this team:",
} as const

// Keep unavailable kinds visible while the rollout switch limits new starts.
export const INSPECTION_KIND_OPTIONS = [
	{ value: "performance", label: INSPECTION_KIND_NAMES.performance, isDisabled: false },
	{ value: "quality", label: INSPECTION_KIND_NAMES.quality, isDisabled: !isInspectionEnabled("quality") },
	{ value: "security", label: "Security (soon)", isDisabled: true },
	{ value: "upgrades", label: "Tech Stack (soon)", isDisabled: true },
]

// what each refusal of a preview or a create says, in place in the dialog
const REFUSAL_LINES: Record<Exclude<InspectionCreateRefusalResponse["refusal"], "short">, string> = {
	notGitHubRepositoryUrl: "That isn't a GitHub repository url. Paste one like https://github.com/owner/name.",
	notFound: "Carl couldn't find that repository on GitHub.",
	notPublic:
		"For a free inspection, paste a public GitHub URL. To use a connected repository, choose a paid inspection.",
	archived: "That repository is archived, so there's nothing new to inspect.",
	planWithoutInspections: NEW_INSPECTION_COPY.enterpriseLine,
	overRepositoryLimit: "You already inspect as many repositories as your plan allows.",
	duplicate: "You already have this kind of inspection for this repository.",
	overTopicLimit: "You're at your topic limit. Delete a topic to make room.",
	overSizeLimit: `Pick workspaces that fit within ${toMegabyteText(INSPECTION_SIZE_LIMIT_BYTES)}.`,
	unknownModulePath: "A picked workspace is no longer in the repository. Get a new cost estimate.",
	overTreeLimit: "This repository is over 1 GB, too large to inspect.",
	budgetSpent: "This month's budget is spent. Inspections come back on the 1st.",
	paused: INSPECTION_START_UNAVAILABLE,
	unknown: "Carl couldn't start that inspection. Try again.",
}

/**
 * Returns the line a refusal shows in the dialog. A refusal for a short budget names the cents short.
 */
export function toInspectionRefusalLine({
	refusal,
	shortCents,
	pauseReason,
}: Pick<InspectionCreateRefusalResponse, "refusal" | "shortCents" | "pauseReason">): string {
	if (refusal === "paused" && pauseReason) {
		return pauseReason === "daily" ? DAILY_INSPECTION_PAUSE : MONTHLY_INSPECTION_PAUSE
	}
	if (refusal === "short") {
		const shortLabel = shortCents ? ` by ${toCentsLabel(shortCents)}` : ""
		return `This month's budget is short${shortLabel} for this inspection.`
	}
	return REFUSAL_LINES[refusal]
}

/**
 * Returns the word before the new inspection estimate: "Minimum" if the estimate is held at the least an inspection
 * is estimated at, and "About" above it.
 */
export function toInspectionEstimateLabel(estimateCents: number): string {
	return estimateCents <= MIN_INSPECTION_ESTIMATE_CENTS
		? NEW_INSPECTION_COPY.minimumEstimateLabel
		: NEW_INSPECTION_COPY.estimateLabel
}

/**
 * Returns a module's label in the picker: its path, or "Everything else" for the root module.
 */
export function toModuleLabel(modulePath: string): string {
	return modulePath === ROOT_MODULE_PATH ? NEW_INSPECTION_COPY.rootModuleLabel : modulePath
}

/**
 * Returns the module paths with the path picked or unpicked, in the modules' order.
 */
export function toToggledModulePaths(modules: RepositoryModule[], modulePaths: string[], path: string): string[] {
	// unpick a picked path, or pick it
	const pickedPaths = new Set(modulePaths)
	if (pickedPaths.has(path)) {
		pickedPaths.delete(path)
	} else {
		pickedPaths.add(path)
	}

	// keep the modules' order
	return modules.map((module) => module.path).filter((modulePath) => pickedPaths.has(modulePath))
}

/**
 * Returns the measured size of a pick against the limit, as "12.4 MB of 40.0 MB", and whether it is over: the picked
 * modules' sum, or the whole repository's measured size if none is picked. A pick of none whose whole size is not
 * known has no total, and its save measures it.
 */
export function toModulePickTotal({
	modules,
	modulePaths,
	wholeRepositoryBytes,
}: {
	modules: RepositoryModule[]
	modulePaths: string[]
	wholeRepositoryBytes: number | null
}): { totalText: string; isOverLimit: boolean; inspectableBytes: number } | null {
	// the picked modules' bytes, or the whole repository's
	const pickedPaths = new Set(modulePaths)
	const pickedBytes = modulePaths.length
		? modules.reduce((sum, module) => sum + (pickedPaths.has(module.path) ? module.inspectableBytes : 0), 0)
		: wholeRepositoryBytes

	// a pick of none whose whole size is not known has no total
	if (pickedBytes === null) {
		return null
	}
	return {
		totalText: toInspectionSizeText(pickedBytes),
		isOverLimit: pickedBytes > INSPECTION_SIZE_LIMIT_BYTES,
		inspectableBytes: pickedBytes,
	}
}

// the dialog's state: the url typed, the latest preview or refusal, and the module paths picked. a story starts the
// dialog in any of them
export type NewInspectionState = {
	inspectionKind?: InspectionPreviewPayload["inspectionKind"]
	usesFreePublicInspectionAllowance?: boolean
	githubGrantId?: string
	isPrivateRepository?: boolean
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

// the new inspection Topic's title, its tags, its visibility, and the UTC time, weekday, and week of the month of its
// monthly Inspections, which the create sends, and the invites a Topic that is not private sends once it exists
export type NewInspectionSettings = {
	// the title typed, or null for the preview's default title
	name: string | null
	tags: string[]
	emailInvites: string[]
	usernameInvites: string[]
	visibility: Visibility

	// the monthly Inspections' UTC time, weekday, and week of the month
	scheduledTime: string
	scheduledDayOfWeek: DayOfWeek
	scheduledWeekOfMonth: WeekOfMonth
}

// a private Topic with the default title, the Health Code tag, and no invites, inspected on the first Monday of each
// month at 9:00 UTC
export const DEFAULT_NEW_INSPECTION_SETTINGS: NewInspectionSettings = {
	name: null,
	tags: [toInspectionTopicLabel()],
	emailInvites: [],
	usernameInvites: [],
	visibility: "private",
	scheduledTime: "09:00",
	scheduledDayOfWeek: "monday",
	scheduledWeekOfMonth: "first",
}

/**
 * Returns the state with a new url, which drops the preview, the refusal, and the picks of the url before it.
 */
export function withRepositoryUrl(repositoryUrl: string): NewInspectionState {
	return { ...EMPTY_NEW_INSPECTION, repositoryUrl }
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
		return { ...state, inspectionPreview: null, refusal: result }
	}
	return {
		...state,
		...(result.isPrivateRepository ? { isPrivateRepository: true } : {}),
		inspectionPreview: result,
		refusal: null,
	}
}

/**
 * Returns the state with a module picked or unpicked, which the dialog previews again.
 */
export function withToggledModule(state: NewInspectionState, path: string): NewInspectionState {
	return { ...state, modulePaths: toToggledModulePaths(toPickerModules(state), state.modulePaths, path) }
}

/**
 * Returns the modules the picker lists: the preview's, or the ones a refusal for the size limit came with.
 */
export function toPickerModules({ inspectionPreview, refusal }: NewInspectionState): RepositoryModule[] {
	return inspectionPreview?.modules ?? refusal?.modules ?? []
}

/**
 * Returns the measured size of what is picked against the limit, as "12.4 MB of 40.0 MB", and whether it is over: the
 * picked modules' sum, or the whole repository's measured size if none is picked.
 */
export function toPickerTotal(state: NewInspectionState): NonNullable<ReturnType<typeof toModulePickTotal>> {
	const wholeRepositoryBytes = state.inspectionPreview?.inspectableBytes ?? state.refusal?.inspectableBytes ?? 0
	const pickTotal = toModulePickTotal({
		modules: toPickerModules(state),
		modulePaths: state.modulePaths,
		wholeRepositoryBytes,
	})
	return (
		pickTotal ?? {
			totalText: toInspectionSizeText(wholeRepositoryBytes),
			isOverLimit: false,
			inspectableBytes: wholeRepositoryBytes,
		}
	)
}

/** Check the confirmed selection and the fields the owner can edit. */
export function canCreateInspection(
	state: NewInspectionState,
	settings: NewInspectionSettings = DEFAULT_NEW_INSPECTION_SETTINGS,
): boolean {
	// A conversion retains the saved title even when an earlier draft was cleared.
	return (
		state.inspectionPreview !== null &&
		state.refusal === null &&
		!toPickerTotal(state).isOverLimit &&
		(!!state.inspectionPreview.conversionTopicId || !!toNewInspectionTopicName(state, settings).trim())
	)
}

/** Signed-in readers can open the dialog for a free Quality Topic when the allowance is available. */
export function canSessionCreateInspection(user: { role?: string | null; plan?: string | null } | undefined): boolean {
	return !!user && (isInspectionEnabled("quality") || canCreatePaidInspection(user))
}

/** The free public repository allowance covers URL-based reads. */
export function canCreatePaidInspection(user: { role?: string | null; plan?: string | null } | undefined): boolean {
	const plan = plans.find((knownPlan) => knownPlan === user?.plan) ?? ("free" satisfies Plan)
	return canOwnInspectionTopics({ isAdmin: isAdminRole(user?.role), plan })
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
	// A conversion keeps the Topic’s chosen day and time. The plan sets its frequency.
	const preview = state.inspectionPreview
	if (preview?.conversionTopicId) {
		return {
			...toInspectionPreviewPayload(state),
			conversionTopicId: preview.conversionTopicId,
			expectedCommitSha: preview.commitSha,
			expectedEstimateCents: preview.estimateCents,
		}
	}
	const { name, tags, scheduledTime, scheduledDayOfWeek, scheduledWeekOfMonth } = settings
	const visibility = state.isPrivateRepository ? "private" : settings.visibility
	const teamId = visibility === "private" ? initialTeam?.teamId : undefined
	return {
		...toInspectionPreviewPayload(state),
		...(state.inspectionPreview?.commitSha
			? {
					expectedCommitSha: state.inspectionPreview.commitSha,
					expectedEstimateCents: state.inspectionPreview.estimateCents,
				}
			: {}),
		...(name === null ? {} : { name: name.trim() }),
		...{ tags, visibility, scheduledTime, scheduledDayOfWeek, scheduledWeekOfMonth },
		...(teamId ? { teamId } : {}),
	}
}

/**
 * Preserve the selected kind, funding and workspaces for both preview and confirmation.
 */
export function toInspectionPreviewPayload({
	inspectionKind = "performance",
	usesFreePublicInspectionAllowance,
	githubGrantId,
	repositoryUrl,
	modulePaths,
}: NewInspectionState): InspectionPreviewPayload {
	return {
		repositoryUrl: repositoryUrl.trim(),
		...(githubGrantId ? { githubGrantId } : {}),
		inspectionKind,
		...(inspectionKind === "quality"
			? { usesFreePublicInspectionAllowance: !githubGrantId && (usesFreePublicInspectionAllowance ?? true) }
			: {}),
		...(modulePaths.length ? { modulePaths } : {}),
	}
}

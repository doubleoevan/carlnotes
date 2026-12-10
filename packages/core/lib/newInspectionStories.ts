// the invented repository and dialog states the web and mobile new inspection dialog stories show: an empty url, a
// preview, a repository over the limit with its workspaces table, a pick, each refusal the dialog must show in place, and
// requests that answer at once, and the Inspect button's start and stop
import {
	type InspectionPreviewResponse,
	type RepositoryModule,
	toDefaultInspectionEstimateCents,
} from "@carlnotes/contracts/inspections"
import { toInspectionTopicName } from "@carlnotes/contracts/topics"
import type { InspectionStartRequests } from "../components/InspectionStartButton"
import type { NewInspectionRequests } from "../components/NewInspectionDialog"
import { SECURITY_INSPECTION_MODEL } from "./inspectionModelOptions"
import {
	EMPTY_NEW_INSPECTION,
	INSPECTION_KIND_OPTIONS,
	type NewInspectionState,
	withInspectionPreviewResult,
	withToggledModule,
} from "./newInspection"

// a fictional repository's modules, its workspaces and everything else last, 52.0 MB in all, over the 50.0 MB limit
const STORY_MODULES: RepositoryModule[] = [
	{ path: "apps/storefront", inspectableBytes: 20_700_000 },
	{ path: "apps/checkout-api", inspectableBytes: 12_400_000 },
	{ path: "packages/inventory", inspectableBytes: 9_800_000 },
	{ path: "packages/pricing", inspectableBytes: 8_500_000 },
	{ path: ".", inspectableBytes: 600_000 },
]

// the repository typed before its preview
const TYPED_STATE: NewInspectionState = {
	...EMPTY_NEW_INSPECTION,
	repositoryUrl: "https://github.com/roastery-labs/bean-market",
}

// Keep the selected inspection type when the owner changes workspaces.
function toStoryInspectionPreview(
	modulePaths: string[],
	{
		inspectionKind = "performance",
		inspectionModel,
	}: Pick<NewInspectionState, "inspectionKind" | "inspectionModel"> = {},
): InspectionPreviewResponse {
	const pickedModules = STORY_MODULES.filter((module) => modulePaths.includes(module.path))
	const inspectableBytes = pickedModules.reduce((sum, module) => sum + module.inspectableBytes, 0)
	// Security has no live pricing. Give the fictional repository a sample Opus estimate.
	const isSecurityInspection = inspectionKind === "security"
	const estimateCents = isSecurityInspection
		? toDefaultInspectionEstimateCents("performance", inspectableBytes, SECURITY_INSPECTION_MODEL)
		: toDefaultInspectionEstimateCents(inspectionKind, inspectableBytes, inspectionModel)
	return {
		githubOwner: "roastery-labs",
		githubName: "bean-market",
		frequency: "monthly",
		canScheduleWeekly: inspectionKind === "upgrades",
		topicName: isSecurityInspection
			? "Bean Market Security inspection"
			: toInspectionTopicName({ githubName: "bean-market" }, inspectionKind),
		modules: STORY_MODULES,
		inspectableBytes,
		estimateCents,
	}
}

// the repository over the limit, with its picker opened by the refusal
const OVER_SIZE_LIMIT_STATE = withInspectionPreviewResult(TYPED_STATE, {
	refusal: "overSizeLimit",
	modules: STORY_MODULES,
	inspectableBytes: 52_000_000,
})

// two modules picked and previewed, 20.9 MB of the limit
const PICKED_STATE = withToggledModule(
	withToggledModule(OVER_SIZE_LIMIT_STATE, "apps/checkout-api"),
	"packages/pricing",
)

/**
 * The dialog states each story opens on.
 */
export const NEW_INSPECTION_STORY_STATES = {
	empty: EMPTY_NEW_INSPECTION,
	overSizeLimit: OVER_SIZE_LIMIT_STATE,
	privateRepository: withInspectionPreviewResult(PICKED_STATE, {
		...toStoryInspectionPreview(PICKED_STATE.modulePaths),
		isPrivateRepository: true,
	}),
	modulesPicked: withInspectionPreviewResult(PICKED_STATE, toStoryInspectionPreview(PICKED_STATE.modulePaths)),
	security: withInspectionPreviewResult(
		{ ...PICKED_STATE, inspectionKind: "security" },
		toStoryInspectionPreview(PICKED_STATE.modulePaths, { inspectionKind: "security" }),
	),
	paused: withInspectionPreviewResult(TYPED_STATE, { refusal: "paused" }),
	overRepositoryLimit: withInspectionPreviewResult(TYPED_STATE, { refusal: "overRepositoryLimit" }),
	short: withInspectionPreviewResult(TYPED_STATE, { refusal: "short", shortCents: 1250 }),
} satisfies Record<string, NewInspectionState>

/**
 * The Team a team page's chooser presets in its story.
 */
export const NEW_INSPECTION_STORY_TEAM = { teamId: "team-roasters", name: "Roasters" }

/**
 * Requests that answer at once: the repository over the limit until a module is picked, then the preview of what is
 * picked, and a created Topic. Nothing reaches the api.
 */
export const NEW_INSPECTION_STORY_REQUESTS: NewInspectionRequests = {
	inspectionKindOptions: INSPECTION_KIND_OPTIONS.map((inspectionKindOption) =>
		inspectionKindOption.value === "security"
			? { ...inspectionKindOption, label: "Security", isDisabled: false }
			: inspectionKindOption,
	),
	readInstalledRepositories: async () => [],
	readInspectionPreview: async (state) =>
		state.modulePaths.length
			? toStoryInspectionPreview(state.modulePaths, state)
			: { refusal: "overSizeLimit", modules: STORY_MODULES, inspectableBytes: 52_000_000 },
	sendInspectionCreate: async () => ({ topicId: "topic-bean-market", inspectionId: "inspection-bean-market" }),
}

// the Inspect button's start and stop, which go through
export const INSPECTION_START_STORY_REQUESTS: InspectionStartRequests = {
	sendInspectionReadPreview: async () => {
		const estimate = {
			baseCommitSha: "61ce271",
			commitSha: "7a02c19",
			payer: "platform" as const,
			changedBytes: 500,
			totalBytes: 10000,
			customerHoldCents: 0,
		}
		return {
			...estimate,
			mode: "incremental",
			ownerFull: false,
			reasons: [],
			estimateCents: 275,
			platformHoldCents: 500,
			confirmation: "incremental",
			fullInspection: {
				...estimate,
				mode: "full",
				ownerFull: true,
				reasons: ["owner"],
				estimateCents: 1099,
				platformHoldCents: 1099,
				confirmation: "full",
			},
		}
	},
	sendInspectionStart: async () => ({ inspectionId: "story-inspection", isAlreadyUnderWay: false }),
	sendInspectionStop: async () => ({ status: "stopped" }),
}

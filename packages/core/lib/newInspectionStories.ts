// the invented repository and dialog states the web and mobile new inspection dialog stories show: an empty url, a
// preview, a repository over the limit with its workspaces table, a pick, a Security inspection on the platform's model
// and on an own key, each refusal the dialog must show in place, and requests that answer at once, and the Inspect
// button's start and stop
import { DEFAULT_INSPECTION_MODEL } from "@carlnotes/contracts/enums"
import {
	INSPECTION_SIZE_LIMIT_BYTES,
	type InspectionPreviewResponse,
	type RepositoryModule,
	toDefaultInspectionEstimateCents,
} from "@carlnotes/contracts/inspections"
import { toInspectionTopicName } from "@carlnotes/contracts/topics"
import type { InspectionStartRequests } from "../components/InspectionStartButton"
import type { NewInspectionRequests } from "../components/NewInspectionDialog"
import {
	EMPTY_NEW_INSPECTION,
	INSPECTION_KIND_OPTIONS,
	type NewInspectionState,
	toInspectionKindOptions,
	toInspectionPreviewPayload,
	withInspectionPreviewResult,
} from "./newInspection"
import { withToggledModule } from "./newInspectionModules"

// a fictional repository's workspaces and the rest of the repository last. the modules total 2.0 MB over the size limit
const STORY_MODULES: RepositoryModule[] = [
	{ path: "apps/storefront", inspectableBytes: INSPECTION_SIZE_LIMIT_BYTES - 29_300_000 },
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

// Keep the selected inspection type and the model it asks for when the owner changes workspaces.
function toStoryInspectionPreview(newInspectionState: NewInspectionState): InspectionPreviewResponse {
	const { inspectionKind, inspectionModel, modulePaths = [] } = toInspectionPreviewPayload(newInspectionState)
	const pickedModules = STORY_MODULES.filter((module) => modulePaths.includes(module.path))
	const inspectableBytes = modulePaths.length
		? pickedModules.reduce((sum, module) => sum + module.inspectableBytes, 0)
		: INSPECTION_SIZE_LIMIT_BYTES
	return {
		githubOwner: "roastery-labs",
		githubName: "bean-market",
		frequency: "monthly",
		canScheduleWeekly: inspectionKind === "upgrades",
		topicName: toInspectionTopicName({ githubName: "bean-market" }, inspectionKind),
		modules: STORY_MODULES,
		...(!modulePaths.length ? { omittedFileCount: 10 } : {}),
		inspectableBytes,
		estimateCents: toDefaultInspectionEstimateCents({
			inspectionKind,
			inspectableBytes,
			inspectionModel: inspectionModel ?? DEFAULT_INSPECTION_MODEL,
			defaultInspectionModel: DEFAULT_INSPECTION_MODEL,
		}),
		defaultInspectionModel: DEFAULT_INSPECTION_MODEL,
	}
}

// Preview the bounded read without requiring a workspace choice.
const OVER_SIZE_LIMIT_STATE = withInspectionPreviewResult(TYPED_STATE, toStoryInspectionPreview(TYPED_STATE))

// two modules picked and previewed, 20.9 MB of the limit, and the same pick for a Security inspection
const PICKED_STATE = withToggledModule(
	withToggledModule(OVER_SIZE_LIMIT_STATE, "apps/checkout-api"),
	"packages/pricing",
)
const SECURITY_PICKED_STATE: NewInspectionState = { ...PICKED_STATE, inspectionKind: "security" }

/**
 * The dialog states each story opens on.
 */
export const NEW_INSPECTION_STORY_STATES = {
	empty: EMPTY_NEW_INSPECTION,
	overSizeLimit: OVER_SIZE_LIMIT_STATE,
	privateRepository: withInspectionPreviewResult(PICKED_STATE, {
		...toStoryInspectionPreview(PICKED_STATE),
		isPrivateRepository: true,
	}),
	modulesPicked: withInspectionPreviewResult(PICKED_STATE, toStoryInspectionPreview(PICKED_STATE)),
	estimateRange: withInspectionPreviewResult(PICKED_STATE, {
		...toStoryInspectionPreview(PICKED_STATE),
		estimateCents: 36111,
		estimateLowCents: 26583,
		estimateHighCents: 46650,
	}),
	security: withInspectionPreviewResult(SECURITY_PICKED_STATE, toStoryInspectionPreview(SECURITY_PICKED_STATE)),
	securityCustomerModel: withInspectionPreviewResult(SECURITY_PICKED_STATE, {
		...toStoryInspectionPreview(SECURITY_PICKED_STATE),
		isUsingCustomerModel: true,
		customerModelId: "anthropic.claude-opus-5-5-v1:0",
	}),
	customerModelWithoutOpus: withInspectionPreviewResult(PICKED_STATE, {
		...toStoryInspectionPreview(PICKED_STATE),
		isUsingCustomerModel: true,
	}),
	paused: withInspectionPreviewResult(TYPED_STATE, { refusal: "paused" }),
	overRepositoryLimit: withInspectionPreviewResult(TYPED_STATE, { refusal: "overRepositoryLimit" }),
	short: withInspectionPreviewResult(TYPED_STATE, {
		refusal: "short",
		shortCents: 1250,
		defaultInspectionModel: DEFAULT_INSPECTION_MODEL,
	}),
} satisfies Record<string, NewInspectionState>

/**
 * The Team a team page's chooser presets in its story.
 */
export const NEW_INSPECTION_STORY_TEAM = { teamId: "team-roasters", name: "Roasters" }

/**
 * Requests that answer at once: the repository over the limit until a module is picked, then the preview of what is
 * picked, and a created Topic. The kinds follow the live flags. Nothing reaches the api.
 */
export const NEW_INSPECTION_STORY_REQUESTS: NewInspectionRequests = {
	inspectionKindOptions: INSPECTION_KIND_OPTIONS,
	readInstalledRepositories: async () => [],
	readInspectionPreview: async (state) => toStoryInspectionPreview(state),
	sendInspectionCreate: async () => ({ topicId: "topic-bean-market", inspectionId: "inspection-bean-market" }),
}

/**
 * The same requests with Security's flag on, as the release that turns it on lists the kinds.
 */
export const NEW_INSPECTION_SECURITY_STORY_REQUESTS: NewInspectionRequests = {
	...NEW_INSPECTION_STORY_REQUESTS,
	inspectionKindOptions: toInspectionKindOptions(true),
}

/**
 * The requests with Security's flag on for an owner whose own key has no Claude Opus model. Security's preview is
 * refused, and every other kind previews on the own key.
 */
export const NEW_INSPECTION_WITHOUT_OPUS_STORY_REQUESTS: NewInspectionRequests = {
	...NEW_INSPECTION_SECURITY_STORY_REQUESTS,
	readInspectionPreview: async (newInspectionState) => {
		if (newInspectionState.inspectionKind === "security") {
			return { refusal: "securityModelUnavailable", isUsingCustomerModel: true }
		}
		return {
			...(await NEW_INSPECTION_STORY_REQUESTS.readInspectionPreview(newInspectionState)),
			isUsingCustomerModel: true,
		}
	},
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

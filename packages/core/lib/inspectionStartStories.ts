// the requests of the web and mobile stories of the Inspect button: its start, its stop, and the estimates of its
// window for each kind of Topic and person that the window tells apart. none of them reaches the api
import { DEFAULT_INSPECTION_MODEL, type InspectionKind, type ReleasedInspectionModel } from "@carlnotes/contracts/enums"
import { inspectionSelectionPrice } from "@carlnotes/contracts/inspectionEstimates"
import type {
	InspectionReadPreview,
	InspectionReadPreviewResponse,
	InspectionStartRefusalResponse,
} from "@carlnotes/contracts/inspections"
import type { InspectionStartRequests } from "../components/InspectionStartButton"

// how long a story's estimate takes, so that its shimmer shows
const STORY_ESTIMATE_MS = 800

// the size of the story's repository, and how much of it changed since the last inspection
const STORY_TOTAL_BYTES = 27_243_155
const STORY_CHANGED_BYTES = 1_770_805

// what a story's window depends on
type StoryEstimateOptions = {
	inspectionKind?: InspectionKind
	inspectionModel?: ReleasedInspectionModel
	payer?: InspectionReadPreview["payer"]
	remainingBudgetCents?: number
}

// the estimate of one inspection at the prices of the chosen AI model
function toStoryEstimate(
	mode: InspectionReadPreview["mode"],
	{
		inspectionKind = "performance",
		inspectionModel = DEFAULT_INSPECTION_MODEL,
		payer = "platform",
		remainingBudgetCents = Number.POSITIVE_INFINITY,
	}: StoryEstimateOptions,
): InspectionReadPreview {
	// a full inspection pays for the whole repository, and an incremental one for what changed
	const price = inspectionSelectionPrice({
		inspectionKind,
		inspectionModel,
		defaultInspectionModel: DEFAULT_INSPECTION_MODEL,
		inspectableBytes: mode === "full" ? STORY_TOTAL_BYTES : STORY_CHANGED_BYTES,
	})
	const overBudgetCents = Math.max(0, price.estimateCents - remainingBudgetCents)
	return {
		...price,
		...(overBudgetCents && { overBudgetCents }),
		...(payer === "platform" && { inspectionModel }),
		baseCommitSha: "61ce271f0a94d2c85be7361940fd8ab25c7e9031",
		commitSha: "7a02c19b6de8043f5a91c7e20d4b8f36a1095ce2",
		mode,
		ownerFull: mode === "full",
		reasons: mode === "full" ? ["owner"] : [],
		payer,
		changedBytes: STORY_CHANGED_BYTES,
		totalBytes: STORY_TOTAL_BYTES,
		platformHoldCents: payer === "platform" ? price.estimateCents : 0,
		customerHoldCents: payer === "customer" ? price.estimateCents : 0,
		confirmation: `${mode}-${inspectionModel}`,
	}
}

// both inspections at the prices of the chosen AI model, for a person who may choose the model and start a full one
function toStoryEstimates(storyEstimateOptions: StoryEstimateOptions): InspectionReadPreviewResponse {
	return {
		...toStoryEstimate("incremental", storyEstimateOptions),
		fullInspection: toStoryEstimate("full", storyEstimateOptions),
	}
}

// a start and a stop that go through, and the estimates that a story gives for the chosen AI model
function createStoryRequests(
	toEstimates: (
		inspectionModel: ReleasedInspectionModel | undefined,
	) => InspectionReadPreviewResponse | InspectionStartRefusalResponse,
): InspectionStartRequests {
	return {
		sendInspectionReadPreview: async (_topicId, { inspectionModel } = {}) => {
			await new Promise((resolve) => setTimeout(resolve, STORY_ESTIMATE_MS))
			return toEstimates(inspectionModel)
		},
		sendInspectionStart: async () => ({ inspectionId: "story-inspection", isAlreadyUnderWay: false }),
		sendInspectionStop: async () => ({ status: "stopped" }),
	}
}

/**
 * The requests of each window that a story opens: a person who pays from their own Budget, a Security inspection with
 * its one AI model, a teammate on a Topic whose owner uses an own key, an inspection over the person's Budget, and a
 * person whose plan has no inspections.
 */
export const INSPECTION_START_STORY_REQUESTS = {
	platform: createStoryRequests((inspectionModel) => toStoryEstimates({ inspectionModel })),
	security: createStoryRequests((inspectionModel) => toStoryEstimates({ inspectionKind: "security", inspectionModel })),
	ownerKeyTeammate: createStoryRequests(() => toStoryEstimate("incremental", { payer: "customer" })),
	overBudget: createStoryRequests((inspectionModel) =>
		toStoryEstimates({ inspectionModel, remainingBudgetCents: 1_200 }),
	),
	planWithoutInspections: createStoryRequests(() => ({ refusal: "planWithoutInspections" })),
} satisfies Record<string, InspectionStartRequests>

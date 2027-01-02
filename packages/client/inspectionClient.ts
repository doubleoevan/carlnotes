import type { ReleasedInspectionModel } from "@carlnotes/contracts/enums"
import {
	type InspectionDismissalReason,
	type InspectionFinding,
	type InspectionFindingResponse,
	type InspectionFindingStatus,
	type InspectionFindingsResponse,
	type InspectionFindingUpdateRefusalResponse,
	type InspectionIssueType,
	inspectionFindingResponse,
	inspectionFindingsByIdResponse,
	inspectionFindingsResponse,
	inspectionFindingUpdateRefusalResponse,
} from "@carlnotes/contracts/inspectionFindings"
import {
	type InspectionRepositoryCheckResponse,
	type InspectionRepositoryModulePathsResponse,
	type InspectionRepositoryModulesRefusalResponse,
	type InspectionRepositoryModulesResponse,
	type InspectionSelection,
	inspectionRepositoryCheckResponse,
	inspectionRepositoryModulePathsResponse,
	inspectionRepositoryModulesRefusalResponse,
	inspectionRepositoryModulesResponse,
	inspectionSelectionEstimate,
	repositoryPicker,
} from "@carlnotes/contracts/inspectionRepositories"

// the typed Hono RPC api client for the inspection routes: the preview and the create of an inspection Topic, the
// start and the stop of an Inspection, the read of its Inspection Findings and of one finding, a reader's thumbs, mark
// fixed, dismiss, and restore, an editor's module picker and Check again of its Inspection Repository, and its report card

import {
	type InspectionReportCardResponse,
	inspectionReportCardResponse,
} from "@carlnotes/contracts/inspectionReportCards"
import {
	INSPECTION_MODEL_HEADER,
	type InspectionCreatePayload,
	type InspectionCreateRefusalResponse,
	type InspectionCreateResponse,
	type InspectionPreviewPayload,
	type InspectionPreviewResponse,
	type InspectionReadPreview,
	type InspectionReadPreviewResponse,
	type InspectionStartRefusalResponse,
	type InspectionStartResponse,
	type InspectionStopResponse,
	type InspectionSubject,
	inspectionCreateRefusalResponse,
	inspectionCreateResponse,
	inspectionPreviewResponse,
	inspectionReadPreview,
	inspectionStartRefusalResponse,
	inspectionStartResponse,
	inspectionStopResponse,
} from "@carlnotes/contracts/inspections"
import { PENDING_WAIT_HEADER } from "@carlnotes/contracts/pendingWork"
import { z } from "zod"
import { type ApiResponse, apiClient, readApiErrorMessage, readApiResponse } from "./apiClient"
import { showFailedWrite } from "./clientWrite"
import { sendUntilDone } from "./pendingWork"

// the statuses a refusal returns with its reason
const REFUSAL_STATUSES = new Set([402, 403, 409, 422, 503])

/**
 * Previews an inspection Topic: the repository, its modules with their sizes, the measured size of what is picked, and
 * the estimate, or the refusal. Any other failure throws an error with the api's reason.
 */
export async function sendInspectionPreview(
	payload: InspectionPreviewPayload,
): Promise<InspectionPreviewResponse | InspectionCreateRefusalResponse> {
	const response = await apiClient().api["inspection-topics"].preview.$post({ json: payload })
	return readInspectionResponse({
		response,
		schema: inspectionPreviewResponse,
		refusalSchema: inspectionCreateRefusalResponse,
		action: "inspection preview",
	})
}

/**
 * Creates an inspection Topic and starts its first Inspection, returning both ids, or the refusal. Any other failure
 * throws an error with the api's reason.
 */
export async function sendInspectionCreate(
	payload: InspectionCreatePayload,
): Promise<InspectionCreateResponse | InspectionCreateRefusalResponse> {
	const response = await apiClient().api["inspection-topics"].$post({ json: payload })
	return readInspectionResponse({
		response,
		schema: inspectionCreateResponse,
		refusalSchema: inspectionCreateRefusalResponse,
		action: "inspection create",
	})
}

/**
 * Starts an Inspection of an inspection Topic, returning the Inspection started or already under way, or the refusal
 * with the cents short if the start gate refused it. Any other failure throws an error with the api's reason.
 */
export async function sendInspectionStart(
	topicId: string,
	preview?: InspectionReadPreview,
): Promise<InspectionStartResponse | InspectionStartRefusalResponse> {
	const response = await apiClient().api.topics[":id"].inspections.$post(
		{ param: { id: topicId } },
		{
			headers: preview
				? {
						"X-Inspection-Confirmation": preview.confirmation,
						"X-Inspection-Full": preview.ownerFull ? "1" : "0",
						...toInspectionModelHeader(preview.inspectionModel),
					}
				: {},
		},
	)
	return readInspectionResponse({
		response,
		schema: inspectionStartResponse,
		refusalSchema: inspectionStartRefusalResponse,
		action: "inspection start",
	})
}

/**
 * Stops the Inspection under way of an inspection Topic, returning "stopped", or "idle" if none was running. A failure
 * throws an error with the api's reason.
 */
export async function sendInspectionStop(topicId: string): Promise<InspectionStopResponse> {
	const response = await apiClient().api.topics[":id"].inspections.stop.$post({ param: { id: topicId } })
	if (!response.ok) {
		throw new Error((await readApiErrorMessage(response)) ?? `inspection stop failed: ${response.status}`)
	}
	return readApiResponse(inspectionStopResponse, response)
}

/**
 * Reads one numbered page of an inspection Topic's Inspection Findings, counted from 1, filtered to the statuses given,
 * the subject if one, and only the findings the latest Inspection read if asked. A failure throws an error with the
 * api's reason.
 */
export async function readInspectionFindings(
	topicId: string,
	{
		statuses,
		issueTypes,
		sort,
		subject,
		isInspected,
		pageNumber,
		pageSize,
	}: {
		statuses?: InspectionFindingStatus[]
		issueTypes?: InspectionIssueType[]
		sort?: "rank" | "recent"
		subject?: InspectionSubject
		isInspected?: boolean
		pageNumber: number
		pageSize: number
	},
): Promise<InspectionFindingsResponse> {
	const response = await apiClient().api.topics[":id"]["inspection-findings"].$get({
		param: { id: topicId },
		query: {
			statuses: statuses?.join(","),
			issueTypes: issueTypes?.join(","),
			sort,
			subject,
			isInspected: isInspected ? "true" : undefined,
			page: String(pageNumber),
			pageSize: String(pageSize),
		},
	})
	if (!response.ok) {
		throw new Error((await readApiErrorMessage(response)) ?? `inspection findings read failed: ${response.status}`)
	}
	return readApiResponse(inspectionFindingsResponse, response)
}

/**
 * Reads an inspection Topic's latest report card, null if no Inspection stored one, and whether the reader may use Fix
 * all. A failure throws an error with the api's reason.
 */
export async function readInspectionReportCard(topicId: string, offset = 0): Promise<InspectionReportCardResponse> {
	// Request subject coverage and allow a report without a score.
	const request = { param: { id: topicId }, query: { areas: "1", ...(offset ? { offset: String(offset) } : {}) } }
	const response = await apiClient().api.topics[":id"]["inspection-report-card"].$get(request)
	if (!response.ok) {
		throw new Error((await readApiErrorMessage(response)) ?? `inspection report card read failed: ${response.status}`)
	}
	return readApiResponse(inspectionReportCardResponse, response)
}

// one Inspection Finding of a Topic, named by both ids
type InspectionFindingKey = { topicId: string; inspectionFindingId: string }

/**
 * Reads one Inspection Finding of a Topic by its id, with the reader's thumbs, or null if the reader may not view the
 * Topic or the Topic holds no such finding. Any other failure throws an error with the api's reason.
 */
export async function readInspectionFinding({
	topicId,
	inspectionFindingId,
}: InspectionFindingKey): Promise<InspectionFinding | null> {
	// a finding the reader may not see is not found
	const findingRoute = apiClient().api.topics[":id"]["inspection-findings"][":findingId"]
	const response = await findingRoute.$get({ param: { id: topicId, findingId: inspectionFindingId } })
	if (response.status === 404) {
		return null
	}

	// any other failure, then the finding
	if (!response.ok) {
		throw new Error((await readApiErrorMessage(response)) ?? `inspection finding read failed: ${response.status}`)
	}
	return (await readApiResponse(inspectionFindingResponse, response)).finding
}

/**
 * Reads the Inspection Findings of those ids that a Topic holds in one request, each with the reader's thumbs, leaving
 * out an id the Topic does not hold. A failure throws an error with the api's reason.
 */
export async function readInspectionFindingsById({
	topicId,
	inspectionFindingIds,
}: {
	topicId: string
	inspectionFindingIds: string[]
}): Promise<InspectionFinding[]> {
	// the read, whose failure throws an error
	const findingsRoute = apiClient().api.topics[":id"]["inspection-findings"]["by-id"]
	const response = await findingsRoute.$get({ param: { id: topicId }, query: { ids: inspectionFindingIds.join(",") } })
	if (!response.ok) {
		throw new Error((await readApiErrorMessage(response)) ?? `inspection findings read failed: ${response.status}`)
	}
	return (await readApiResponse(inspectionFindingsByIdResponse, response)).findings
}

/**
 * Sets the reader's thumbs on an Inspection Finding with the note beside them, or clears both for a null rating,
 * returning the finding as it now is. A note left out keeps the saved one. A failed write shows the app's failed write
 * message and returns null.
 */
export async function sendInspectionFindingRating({
	topicId,
	inspectionFindingId,
	rating,
	note,
}: InspectionFindingKey & {
	rating: Exclude<InspectionFinding["rating"], undefined>
	note?: string
}): Promise<InspectionFinding | null> {
	// the write, whose failure shows the failed write message
	const findingRoute = apiClient().api.topics[":id"]["inspection-findings"][":findingId"]
	const request = findingRoute.rating.$post({
		param: { id: topicId, findingId: inspectionFindingId },
		json: note === undefined ? { rating } : { rating, note },
	})
	if (!(await showFailedWrite({ request, action: "rate inspection finding" }))) {
		return null
	}
	return (await readApiResponse(inspectionFindingResponse, await request)).finding
}

/**
 * Marks an Inspection Finding fixed, returning the finding as it now is, or the status that refused it.
 */
export async function sendInspectionFindingMarkFixed(
	topicId: string,
	findingId: string,
): Promise<InspectionFindingResponse | InspectionFindingUpdateRefusalResponse> {
	const findingRoute = apiClient().api.topics[":id"]["inspection-findings"][":findingId"]
	const response = await findingRoute["mark-fixed"].$post({ param: { id: topicId, findingId } })
	return readInspectionFindingUpdate(response, "mark fixed")
}

/**
 * Dismisses an Inspection Finding with a reason, returning the finding as it now is, or the status that refused it.
 */
export async function sendInspectionFindingDismissal(
	topicId: string,
	findingId: string,
	issueDismissalReason: InspectionDismissalReason,
): Promise<InspectionFindingResponse | InspectionFindingUpdateRefusalResponse> {
	const findingRoute = apiClient().api.topics[":id"]["inspection-findings"][":findingId"]
	const response = await findingRoute.dismiss.$post({
		param: { id: topicId, findingId },
		json: { issueDismissalReason },
	})
	return readInspectionFindingUpdate(response, "dismissal")
}

/**
 * Restores a dismissed Inspection Finding or one marked fixed to open, returning the finding as it now is, or the
 * status that refused it.
 */
export async function sendInspectionFindingRestore(
	topicId: string,
	findingId: string,
): Promise<InspectionFindingResponse | InspectionFindingUpdateRefusalResponse> {
	const findingRoute = apiClient().api.topics[":id"]["inspection-findings"][":findingId"]
	const response = await findingRoute.restore.$post({ param: { id: topicId, findingId } })
	return readInspectionFindingUpdate(response, "restore")
}

// read a finding update's response: the finding, or the refusal that names its status
function readInspectionFindingUpdate(
	response: ReadInspectionResponseOptions<z.ZodType, z.ZodType>["response"],
	action: string,
): Promise<InspectionFindingResponse | InspectionFindingUpdateRefusalResponse> {
	return readInspectionResponse({
		response,
		schema: inspectionFindingResponse,
		refusalSchema: inspectionFindingUpdateRefusalResponse,
		action: `inspection finding ${action}`,
	})
}

/**
 * Reads the module picker of an inspection Topic's Inspection Repository for an editor: its modules with their sizes at the
 * default branch's commit, the module paths it picks, and the measured size, or the refusal. Any other failure throws
 * an error with the api's reason.
 */
export async function readInspectionRepositoryModules(
	topicId: string,
): Promise<InspectionRepositoryModulesResponse | InspectionRepositoryModulesRefusalResponse> {
	const response = await apiClient().api.topics[":id"].repository.modules.$get({ param: { id: topicId } })
	return readInspectionResponse({
		response,
		schema: inspectionRepositoryModulesResponse,
		refusalSchema: inspectionRepositoryModulesRefusalResponse,
		action: "repository modules read",
	})
}

/**
 * Saves the module paths an editor picked, none for the whole repository, returning the saved pick with the pause that
 * remains, or the refusal. Any other failure throws an error with the api's reason.
 */
export async function sendInspectionRepositoryModulePaths(
	topicId: string,
	modulePaths?: string[],
	inspectionModel?: ReleasedInspectionModel,
): Promise<InspectionRepositoryModulePathsResponse | InspectionRepositoryModulesRefusalResponse> {
	const response = await apiClient().api.topics[":id"].repository["module-paths"].$put({
		param: { id: topicId },
		json: { modulePaths, inspectionModel },
	})
	return readInspectionResponse({
		response,
		schema: inspectionRepositoryModulePathsResponse,
		refusalSchema: inspectionRepositoryModulesRefusalResponse,
		action: "repository module paths save",
	})
}

/**
 * Reads an editor's paused Inspection Repository again, returning the pause reason that remains, or null if the pause
 * cleared. A failure throws an error with the api's reason.
 */
export async function sendInspectionRepositoryCheck(topicId: string): Promise<InspectionRepositoryCheckResponse> {
	const response = await apiClient().api.topics[":id"].repository.check.$post({ param: { id: topicId } })
	if (!response.ok) {
		throw new Error((await readApiErrorMessage(response)) ?? `repository check failed: ${response.status}`)
	}
	return readApiResponse(inspectionRepositoryCheckResponse, response)
}

// a response, the schemas of its body and of its refusal, and the action an error names
type ReadInspectionResponseOptions<Body extends z.ZodType, Refusal extends z.ZodType> = {
	response: ApiResponse & { clone(): { json(): Promise<unknown> } }
	schema: Body
	refusalSchema: Refusal
	action: string
}

// a refusal's body if a refusal status carries one, or else the response's body. a failure with no refusal, such as a
// 503 while Temporal or GitHub is unavailable, throws an error with the api's reason
async function readInspectionResponse<Body extends z.ZodType, Refusal extends z.ZodType>({
	response,
	schema,
	refusalSchema,
	action,
}: ReadInspectionResponseOptions<Body, Refusal>): Promise<z.infer<Body> | z.infer<Refusal>> {
	// a refusal names its reason
	if (REFUSAL_STATUSES.has(response.status)) {
		const refusalResponse = refusalSchema.safeParse(
			await response
				.clone()
				.json()
				.catch(() => null),
		)
		if (refusalResponse.success) {
			return refusalResponse.data
		}
	}

	// any other failure, then the body
	if (!response.ok) {
		throw new Error((await readApiErrorMessage(response)) ?? `${action} failed: ${response.status}`)
	}
	return readApiResponse(schema, response)
}

/**
 * Asks for the estimates of a manual read on the chosen AI model, or else on the saved one, and polls while the
 * inspections worker makes them. Returns the refusal if the person can't pay for an Inspection.
 */
export async function sendInspectionReadPreview(
	topicId: string,
	{
		ownerFull = false,
		inspectionModel,
		signal,
	}: { ownerFull?: boolean; inspectionModel?: ReleasedInspectionModel; signal?: AbortSignal } = {},
): Promise<InspectionReadPreviewResponse | InspectionStartRefusalResponse> {
	const response = await sendUntilDone(
		(pendingWait) =>
			apiClient().api.topics[":id"].inspections.estimate.$post(
				{ param: { id: topicId } },
				{
					headers: {
						"X-Inspection-Full": ownerFull ? "1" : "0",
						[PENDING_WAIT_HEADER]: pendingWait,
						...toInspectionModelHeader(inspectionModel),
					},
					init: { signal },
				},
			),
		signal,
	)
	return readInspectionResponse({
		response,
		schema: inspectionReadPreview,
		refusalSchema: inspectionStartRefusalResponse,
		action: "inspection estimate",
	})
}

// returns the header that names the model of one Inspection, or none for the saved model
function toInspectionModelHeader(inspectionModel?: ReleasedInspectionModel): Record<string, string> {
	return inspectionModel ? { [INSPECTION_MODEL_HEADER]: inspectionModel } : {}
}

/** Recheck the draft against the same snapshot and file notes as the next Inspection. */
export async function sendInspectionSelectionEstimate(
	topicId: string,
	selection: InspectionSelection,
	signal?: AbortSignal,
): Promise<z.infer<typeof inspectionSelectionEstimate>> {
	const response = await sendUntilDone(
		(pendingWait) =>
			apiClient().api.topics[":id"].repository.estimate.$post(
				{ param: { id: topicId }, json: selection },
				{ headers: { [PENDING_WAIT_HEADER]: pendingWait }, init: { signal } },
			),
		signal,
	)
	return readApiResponse(inspectionSelectionEstimate, response)
}

export type InstalledRepository = z.infer<typeof repositoryPicker>["repositories"][number]
/** The API returns eligible repository grants, never installation credentials. */
export async function readInstalledRepositories(cursor?: string): Promise<z.infer<typeof repositoryPicker>> {
	const response = await apiClient().api["github-app"].repositories.$get({ query: cursor ? { cursor } : {} })
	return readApiResponse(repositoryPicker, response)
}
/** Begin setup only on a user gesture. */
export async function startGithubInstallation(): Promise<string> {
	const response = await apiClient().api["github-app"].connect.$post()
	const { url } = await readApiResponse(z.object({ url: z.url().regex(/^https:\/\/github\.com\/apps\//) }), response)
	return url
}

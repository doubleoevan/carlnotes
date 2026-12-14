// the typed Hono RPC api client for an Inspection Finding's Fix Prompt and the export of every issue the issues list
// shows, which the api builds from the findings at once and which cost nothing

import {
	type FixPrompt,
	type FixPromptExport,
	fixPromptExportResponse,
	fixPromptResponse,
} from "@carlnotes/contracts/fixPrompts"
import type { InspectionFindingStatus } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { apiClient, readApiErrorMessage, readApiResponse } from "./apiClient"

// the inspection Topic and the Inspection Finding whose Fix Prompt a request reads
export type FixPromptRequestOptions = { topicId: string; inspectionFindingId: string; packageChangeActionId?: string }

// the inspection Topic, the statuses to export, every status if none, and a report card row's subject, order by
// severity, and its findings that the latest Inspection read
export type FixPromptExportRequestOptions = {
	// the issues list's package name search and package change filters
	packageNameSearch?: string
	packageChangeFilters?: string
	topicId: string
	statuses?: InspectionFindingStatus[]
	subject?: InspectionSubject
	order?: "severity"
	isInspected?: boolean
}

/**
 * Reads an Inspection Finding's Fix Prompt. A failure throws an error with the api's reason.
 */
export async function readFixPrompt({
	topicId,
	inspectionFindingId,
	packageChangeActionId,
}: FixPromptRequestOptions): Promise<FixPrompt> {
	// the read
	const fixPromptRoute = apiClient().api.topics[":id"]["inspection-findings"][":findingId"]["fix-prompt"]
	const response = await fixPromptRoute.$get({
		param: { id: topicId, findingId: inspectionFindingId },
		query: { packageChangeActionId },
	})

	// a failure names its reason, then the body
	if (!response.ok) {
		throw new Error((await readApiErrorMessage(response)) ?? `fix prompt read failed: ${response.status}`)
	}
	return readApiResponse(fixPromptResponse, response)
}

/**
 * Reads the export of every issue of the statuses as one agent prompt. A failure throws an error with the api's reason.
 */
export async function readFixPromptExport({
	topicId,
	statuses,
	subject,
	order,
	isInspected,
	packageNameSearch,
	packageChangeFilters,
}: FixPromptExportRequestOptions): Promise<FixPromptExport> {
	// the read
	const response = await apiClient().api.topics[":id"]["fix-prompt"].$get({
		param: { id: topicId },
		query: {
			packageNameSearch,
			packageChangeFilters,
			statuses: statuses?.join(","),
			subject,
			order,
			isInspected: isInspected ? "true" : undefined,
		},
	})

	// a failure names its reason, then the body
	if (!response.ok) {
		throw new Error((await readApiErrorMessage(response)) ?? `fix prompt export failed: ${response.status}`)
	}
	return readApiResponse(fixPromptExportResponse, response)
}

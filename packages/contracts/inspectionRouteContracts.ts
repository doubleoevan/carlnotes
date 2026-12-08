import { inspectionReadPreview, repositoryPicker } from "./inspections"
// the inspection routes the app reaches: the preview and the create of an inspection Topic, the start and the stop of
// an Inspection of an inspection Topic, the read of its Inspection Findings and of one finding, a reader's thumbs, mark
// fixed, dismiss, and restore, an editor's module picker and Check again of its Inspection Repository, and an Inspection
// Finding's Fix Prompt, and an inspection Topic's report card

import type { ApiRouteContract } from "./apiRouteContracts"
import { fixPromptExportQuery, fixPromptExportResponse, fixPromptResponse } from "./fixPrompts"
import { inspectionReportCardResponse } from "./inspectionReportCards"
import {
	inspectionCreatePayload,
	inspectionCreateResponse,
	inspectionFindingDismissPayload,
	inspectionFindingResponse,
	inspectionFindingsQuery,
	inspectionFindingsResponse,
	inspectionPreviewPayload,
	inspectionPreviewResponse,
	inspectionRepositoryCheckResponse,
	inspectionRepositoryModulePathsPayload,
	inspectionRepositoryModulePathsResponse,
	inspectionRepositoryModulesResponse,
	inspectionStartResponse,
	inspectionStopResponse,
} from "./inspections"
import { findingRatingPayload } from "./payloads"
import { idAndFindingParam, idParam } from "./routeShapes"

// the entries, in client function order
export const inspectionRouteContracts: Record<string, ApiRouteContract> = {
	"inspectionClient.sendInspectionPreview": {
		method: "POST",
		path: "/api/inspection-topics/preview",
		body: { json: inspectionPreviewPayload },
		response: inspectionPreviewResponse,
	},
	"inspectionClient.sendInspectionCreate": {
		method: "POST",
		path: "/api/inspection-topics",
		body: { json: inspectionCreatePayload },
		response: inspectionCreateResponse,
	},
	"inspectionClient.readInstalledRepositories": {
		method: "GET",
		path: "/api/github-app/repositories",
		response: repositoryPicker,
	},
	"inspectionClient.sendInspectionReadPreview": {
		method: "POST",
		path: "/api/topics/:id/inspections/estimate",
		params: idParam,
		response: inspectionReadPreview,
	},
	"inspectionClient.sendInspectionStart": {
		method: "POST",
		path: "/api/topics/:id/inspections",
		params: idParam,
		response: inspectionStartResponse,
	},
	"inspectionClient.sendInspectionStop": {
		method: "POST",
		path: "/api/topics/:id/inspections/stop",
		params: idParam,
		response: inspectionStopResponse,
	},
	"inspectionClient.readInspectionFindings": {
		method: "GET",
		path: "/api/topics/:id/inspection-findings",
		params: idParam,
		query: inspectionFindingsQuery,
		response: inspectionFindingsResponse,
	},
	"inspectionClient.readInspectionFinding": {
		method: "GET",
		path: "/api/topics/:id/inspection-findings/:findingId",
		params: idAndFindingParam,
		response: inspectionFindingResponse,
	},
	"inspectionClient.sendInspectionFindingRating": {
		method: "POST",
		path: "/api/topics/:id/inspection-findings/:findingId/rating",
		params: idAndFindingParam,
		body: { json: findingRatingPayload },
		response: inspectionFindingResponse,
	},
	"inspectionClient.sendInspectionFindingMarkFixed": {
		method: "POST",
		path: "/api/topics/:id/inspection-findings/:findingId/mark-fixed",
		params: idAndFindingParam,
		response: inspectionFindingResponse,
	},
	"inspectionClient.sendInspectionFindingDismissal": {
		method: "POST",
		path: "/api/topics/:id/inspection-findings/:findingId/dismiss",
		params: idAndFindingParam,
		body: { json: inspectionFindingDismissPayload },
		response: inspectionFindingResponse,
	},
	"inspectionClient.sendInspectionFindingRestore": {
		method: "POST",
		path: "/api/topics/:id/inspection-findings/:findingId/restore",
		params: idAndFindingParam,
		response: inspectionFindingResponse,
	},
	"inspectionClient.readInspectionRepositoryModules": {
		method: "GET",
		path: "/api/topics/:id/repository/modules",
		params: idParam,
		response: inspectionRepositoryModulesResponse,
	},
	"inspectionClient.sendInspectionRepositoryModulePaths": {
		method: "PUT",
		path: "/api/topics/:id/repository/module-paths",
		params: idParam,
		body: { json: inspectionRepositoryModulePathsPayload },
		response: inspectionRepositoryModulePathsResponse,
	},
	"inspectionClient.sendInspectionRepositoryCheck": {
		method: "POST",
		path: "/api/topics/:id/repository/check",
		params: idParam,
		response: inspectionRepositoryCheckResponse,
	},
	"inspectionClient.readInspectionReportCard": {
		method: "GET",
		path: "/api/topics/:id/inspection-report-card",
		params: idParam,
		response: inspectionReportCardResponse,
	},
	"fixPromptClient.readFixPrompt": {
		method: "GET",
		path: "/api/topics/:id/inspection-findings/:findingId/fix-prompt",
		params: idAndFindingParam,
		response: fixPromptResponse,
	},
	"fixPromptClient.readFixPromptExport": {
		method: "GET",
		path: "/api/topics/:id/fix-prompt",
		params: idParam,
		query: fixPromptExportQuery,
		response: fixPromptExportResponse,
	},
}

// the admin console's report calls: the open reports, their count for the badge, and resolving one
import { type TableQuery, toTableQuery } from "@carlnotes/contracts/pagination"
import {
	type AdminReportsResponse,
	adminReportCountResponse,
	adminReportsResponse,
	type ReportResolution,
} from "@carlnotes/contracts/reports"
import { apiClient } from "./apiClient"

/**
 * Reads one page of the open reports in the table's order, or newest first with the focused report before the rest.
 * Throws an error on a rejection.
 */
export async function fetchAdminReports({
	table,
	focusedReportId,
	signal,
}: {
	table: TableQuery
	focusedReportId?: string
	signal?: AbortSignal
}): Promise<AdminReportsResponse> {
	const response = await apiClient().api.admin.reports.$get(
		{ query: { ...toTableQuery(table), focusedReportId } },
		{ init: { signal } },
	)
	if (!response.ok) {
		throw new Error(`reports failed: ${response.status}`)
	}
	return adminReportsResponse.parse(await response.json())
}

/**
 * Reads the open report count. Throws an error on a rejection.
 */
export async function fetchOpenReportCount(): Promise<number> {
	const response = await apiClient().api.admin.reports.count.$get()
	if (!response.ok) {
		throw new Error(`report count failed: ${response.status}`)
	}
	return adminReportCountResponse.parse(await response.json()).openReportCount
}

/**
 * Resolves one report by removing its content, putting an admin block on its author, or clearing it. Throws an error on a rejection.
 */
export async function sendReportResolution(reportId: string, resolution: ReportResolution): Promise<void> {
	const response = await apiClient().api.admin.reports[":id"].resolve.$post({
		param: { id: reportId },
		json: { resolution },
	})
	if (!response.ok) {
		throw new Error(`report resolution failed: ${response.status}`)
	}
}

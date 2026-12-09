// an Inspection Finding's Fix Prompt read, for the route and read_fix_prompt, and the export of every issue the issues
// list shows: the Topic the user may view and the gate, then each finding as the page read returns it with its fix
// sketch, assembled with no model call and no read of GitHub

import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { FixPrompt, FixPromptCaseName, FixPromptExport } from "@carlnotes/contracts/fixPrompts"
import {
	INSPECTION_KINDS,
	type InspectionFindingStatus,
	type InspectionSubject,
} from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { loadFixPromptModelLines } from "@carlnotes/db/fixPromptModelRecommendations"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { and, eq } from "drizzle-orm"
import { isAllowed } from "../authorization"
import { loadViewableTopic } from "../topic/accessibleFindings"
import { assembleFixPrompt, assembleFixPromptExport } from "./assembleFixPrompt"
import { toFixPromptExportFixEffort, toFixPromptFixEffort } from "./fixPromptFixEffort"
import { type InspectionFindingsOrder, readFixPromptFindings, readInspectionFinding } from "./inspectionFindingsRead"

// Performance uses the default Fix Prompt case.
const FIX_PROMPT_CASE_NAME: FixPromptCaseName = "default"

// Limit the number of inspection findings decrypted for one export.
const MAX_FIX_PROMPT_EXPORT_INSPECTION_FINDINGS = 500

// a read: the signed-in user, the Topic, and the finding
export type FixPromptReadOptions = { userId: string; topicId: string; inspectionFindingId: string }

// a Topic the user may not view, not an inspection Topic, or with no such finding, or a gate the user fails
type FixPromptRefusal = { outcome: "notFound" } | { outcome: "forbidden" }

// the Fix Prompt, or the refusal
export type FixPromptReadResult = { outcome: "returned"; fixPrompt: FixPrompt } | FixPromptRefusal

// an export: the signed-in user, the Topic, the statuses to export, every status if none, and a report card row's
// subject, order by severity, and its findings that the latest Inspection read
type FixPromptExportOptions = {
	userId: string
	topicId: string
	statuses?: InspectionFindingStatus[]
	subject?: InspectionSubject
	order?: InspectionFindingsOrder
	isInspected?: boolean
}

// the export, or the refusal
type FixPromptExportResult = { outcome: "returned"; fixPromptExport: FixPromptExport } | FixPromptRefusal

/**
 * Returns a finding's Fix Prompt behind `fixPrompt:read`: each format assembled from the finding's stored fields at the
 * commit where it was last seen, with the model lines of its fix effort read now. It writes and charges nothing.
 */
export async function readFixPrompt({
	userId,
	topicId,
	inspectionFindingId,
}: FixPromptReadOptions): Promise<FixPromptReadResult> {
	// the Topic's inspection kind if the gate passes
	const gateResult = await passFixPromptGate(userId, topicId)
	if (gateResult.outcome !== "allowed") {
		return gateResult
	}
	const { inspectionKind } = gateResult

	// the finding as the page read returns it, and its fix sketch and fix effort
	const [finding, [fixFieldRow]] = await Promise.all([
		readInspectionFinding({ topicId, findingId: inspectionFindingId, userId }),
		db
			.select({
				fixSketch: inspectionFindings.fixSketch,
				fixEffort: inspectionFindings.fixEffort,
				fixGuidance: inspectionFindings.fixGuidance,
			})
			.from(inspectionFindings)
			.where(and(eq(inspectionFindings.id, inspectionFindingId), eq(inspectionFindings.topicId, topicId))),
	])
	if (!finding || !fixFieldRow) {
		return { outcome: "notFound" }
	}

	// the model lines of the finding's fix effort, and each format in the shape of the kind's case
	const modelLines = await loadFixPromptModelLines({
		inspectionKind,
		caseName: FIX_PROMPT_CASE_NAME,
		fixEffort: toFixPromptFixEffort(fixFieldRow.fixEffort),
	})
	const { shape } = INSPECTION_KINDS[inspectionKind].fixPromptCases[FIX_PROMPT_CASE_NAME]
	const formats = assembleFixPrompt({
		finding,
		fixGuidance: fixFieldRow.fixGuidance,
		fixSketch: fixFieldRow.fixSketch,
		shape,
	})
	const commitSubject = finding.lastSeenCommitSubject ?? null
	return {
		outcome: "returned",
		fixPrompt: { commitSha: finding.lastSeenCommitSha, commitSubject, formats, modelLines },
	}
}

/**
 * Returns the export behind `fixPrompt:read`: one agent prompt that works through every issue of the statuses and the
 * subject, in the issues list's order or by severity with hot path issues first, with the model lines read now of its
 * hardest issue's fix effort, raised by how many issues it holds. It writes and charges nothing.
 */
export async function readFixPromptExport({
	userId,
	topicId,
	statuses,
	subject,
	order,
	isInspected,
}: FixPromptExportOptions): Promise<FixPromptExportResult> {
	// the Topic's inspection kind if the gate passes
	const gateResult = await passFixPromptGate(userId, topicId)
	if (gateResult.outcome !== "allowed") {
		return gateResult
	}
	const { inspectionKind } = gateResult

	// the findings with their fix sketches and fix efforts in the asked order, and the model lines of the export's fix
	// effort
	const findings = await readFixPromptFindings({
		topicId,
		userId,
		statuses: statuses ?? (order === "severity" ? ["open", "reopened"] : undefined),
		subject,
		order: inspectionKind === "quality" ? "list" : order,
		isInspected: inspectionKind === "quality" || order === "severity" ? true : isInspected,
		limit: MAX_FIX_PROMPT_EXPORT_INSPECTION_FINDINGS,
	})
	const modelLines = await loadFixPromptModelLines({
		inspectionKind,
		caseName: FIX_PROMPT_CASE_NAME,
		fixEffort: toFixPromptExportFixEffort(findings.map(({ fixEffort }) => fixEffort)),
	})

	// one agent prompt in the shape of the kind's case
	const { shape } = INSPECTION_KINDS[inspectionKind].fixPromptCases[FIX_PROMPT_CASE_NAME]
	const text = assembleFixPromptExport({ findings, shape })
	return { outcome: "returned", fixPromptExport: { issueCount: findings.length, text, modelLines } }
}

// a Topic the user may not view or that is not an inspection Topic, then the gate, asked on every read
async function passFixPromptGate(
	userId: string,
	topicId: string,
): Promise<{ outcome: "allowed"; inspectionKind: InspectionKind } | FixPromptRefusal> {
	const topic = await loadViewableTopic(userId, topicId)
	const inspectionKind = topic?.inspectionKind
	if (!topic || !inspectionKind) {
		return { outcome: "notFound" }
	}

	// the gate
	const isFixPromptReadAllowed = await isAllowed(userId, "fixPrompt:read", topic)
	return isFixPromptReadAllowed ? { outcome: "allowed", inspectionKind } : { outcome: "forbidden" }
}

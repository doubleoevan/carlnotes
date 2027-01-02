// an Inspection Finding's Fix Prompt read, for the route and read_fix_prompt, and the export of every issue the issues
// list shows: the Topic the user may view and the gate, then each finding as the page read returns it with its fix
// sketch, assembled with no model call and no read of GitHub

import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { FixPrompt, FixPromptCaseName, FixPromptExport } from "@carlnotes/contracts/fixPrompts"
import type { InspectionFindingStatus } from "@carlnotes/contracts/inspectionFindings"
import {
	type InspectionPackageChange,
	selectInspectionPackageChanges,
} from "@carlnotes/contracts/inspectionPackageChanges"
import { INSPECTION_KINDS, type InspectionSubject } from "@carlnotes/contracts/inspections"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { db } from "@carlnotes/db"
import { loadFixPromptModelLines } from "@carlnotes/db/fixPromptModelRecommendations"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { isRankedInCode } from "@carlnotes/pipeline/inspections/rankInspectionFindings"
import { restoreFindingServerNames } from "@carlnotes/pipeline/inspections/serverPlaceholders"
import { and, eq } from "drizzle-orm"
import { isAllowed } from "../authorization"
import { loadViewableTopic } from "../topic/accessibleFindings"
import { assembleFixPrompt } from "./assembleFixPrompt"
import { assembleFixPromptExport, countFixGroups } from "./assembleFixPromptExport"
import { type FixPromptFinding, fixFieldColumns, readFixPromptFindings } from "./fixPromptFindingsRead"
import { toFixPromptExportFixEffort, toFixPromptFixEffort } from "./fixPromptFixEffort"
import type { InspectionFindingsOrder } from "./inspectionFindingRows"
import { readInspectionFinding } from "./inspectionFindingsRead"
import { readPublishedPackageChangeData } from "./inspectionPackageChanges"

// Performance uses the default Fix Prompt case.
const FIX_PROMPT_CASE_NAME: FixPromptCaseName = "default"

// Limit the number of inspection findings decrypted for one export.
const MAX_FIX_PROMPT_EXPORT_INSPECTION_FINDINGS = 500

// a read: the signed-in user, the Topic, and the finding
export type FixPromptReadOptions = {
	userId: string
	topicId: string
	inspectionFindingId: string
	packageChangeActionId?: string
}

// a Topic the user may not view, not an inspection Topic, or with no such finding, or a gate the user fails
type FixPromptRefusal = { outcome: "notFound" } | { outcome: "forbidden" }

// the Fix Prompt, or the refusal
export type FixPromptReadResult = { outcome: "returned"; fixPrompt: FixPrompt } | FixPromptRefusal

// an export: the signed-in user, the Topic, the statuses to export, every status if none, and a report card row's
// subject, order by severity, and its findings that the latest Inspection read
type FixPromptExportOptions = {
	userId: string
	topicId: string
	// the statuses, the Tech Stack search and filters, the subject, the order, and whether only the latest read counts
	statuses?: InspectionFindingStatus[]
	packageNameSearch?: string
	packageChangeFilters?: string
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
	packageChangeActionId,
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
			.select(fixFieldColumns)
			.from(inspectionFindings)
			.where(and(eq(inspectionFindings.id, inspectionFindingId), eq(inspectionFindings.topicId, topicId))),
	])
	if (!finding || !fixFieldRow) {
		return { outcome: "notFound" }
	}

	// A published action must still belong to this issue and Topic after the permission check.
	let promptFinding: FixPromptFinding = { finding, ...restoreFindingServerNames(fixFieldRow) }
	if (packageChangeActionId !== undefined) {
		if (inspectionKind !== "upgrades") {
			return { outcome: "notFound" }
		}
		const publication = await readPublishedPackageChangeData(topicId)
		const action = publication.page.inspectionPackageChanges.find(
			(row) => row.inspectionFindingId === inspectionFindingId && row.packageChangeActionId === packageChangeActionId,
		)
		const selected = action && toPackageChangePromptFinding(promptFinding, action, publication)
		if (!selected) {
			return { outcome: "notFound" }
		}
		promptFinding = selected
	}

	// the model lines of the finding's fix effort, and each format in the shape of the kind's case
	const modelLines = await loadFixPromptModelLines({
		inspectionKind,
		caseName: FIX_PROMPT_CASE_NAME,
		fixEffort: toFixPromptFixEffort(promptFinding.fixEffort, promptFinding.finding),
	})
	const { shape } = INSPECTION_KINDS[inspectionKind].fixPromptCases[FIX_PROMPT_CASE_NAME]
	const formats = assembleFixPrompt({
		finding: promptFinding.finding,
		fixGuidance: promptFinding.fixGuidance,
		fixSketch: promptFinding.fixSketch,
		shape: inspectionKind === "upgrades" && needsMigrationPlan(promptFinding) ? "planPackageMigration" : shape,
	})
	const commitSubject = promptFinding.finding.lastSeenCommitSubject ?? null
	return {
		outcome: "returned",
		fixPrompt: {
			...(promptFinding.finding.expectedBehavior
				? {
						expectedBehavior: promptFinding.finding.expectedBehavior,
						testForm: promptFinding.finding.testForm,
						proofTest: promptFinding.finding.proofTest,
					}
				: {}),
			commitSha: promptFinding.finding.lastSeenCommitSha,
			commitSubject,
			formats,
			modelLines,
		},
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
	packageNameSearch,
	packageChangeFilters,
}: FixPromptExportOptions): Promise<FixPromptExportResult> {
	// the Topic's inspection kind if the gate passes
	const gateResult = await passFixPromptGate(userId, topicId)
	if (gateResult.outcome !== "allowed") {
		return gateResult
	}
	const { inspectionKind } = gateResult

	// Select distinct issues before the limit, then restore the requested actions in impact order.
	const selection =
		inspectionKind === "upgrades" && (packageNameSearch !== undefined || packageChangeFilters !== undefined)
			? await selectPackageChangeActions(topicId, packageNameSearch, packageChangeFilters)
			: undefined

	// a kind ranked in code exports the latest read's issues in the order its ranking saved
	const isCodeRanked = isRankedInCode(inspectionKind)
	const issueFindings = await readFixPromptFindings({
		selectedIds: selection?.findingIds,
		topicId,
		userId,
		statuses: statuses ?? (order === "severity" ? ["open", "reopened"] : undefined),
		subject,
		order: isCodeRanked ? "list" : order,
		isInspected: isCodeRanked || order === "severity" ? true : isInspected,
		limit: MAX_FIX_PROMPT_EXPORT_INSPECTION_FINDINGS,
	})
	const findings = selection
		? selectedPromptFindings(issueFindings, selection)
		: inspectionKind === "upgrades"
			? await withMigrationEntries(topicId, issueFindings)
			: issueFindings
	const inspectionFindingCount = new Set(findings.map(({ finding }) => finding.id)).size
	const modelLines = await loadFixPromptModelLines({
		inspectionKind,
		caseName: FIX_PROMPT_CASE_NAME,
		fixEffort: toFixPromptExportFixEffort(
			findings.map(({ fixEffort, finding }) => toFixPromptFixEffort(fixEffort, finding)),
		),
	})

	// one agent prompt in the shape of the kind's case, and the count of the fix groups it lists
	const { shape: caseShape } = INSPECTION_KINDS[inspectionKind].fixPromptCases[FIX_PROMPT_CASE_NAME]
	const shape = inspectionKind === "upgrades" && findings.some(needsMigrationPlan) ? "planPackageMigration" : caseShape
	const text = assembleFixPromptExport({
		findings,
		hasSharedInspectionFindings: inspectionFindingCount < findings.length,
		shape,
	})
	const fixGroupCount = countFixGroups({ findings, shape })
	return { outcome: "returned", fixPromptExport: { issueCount: fixGroupCount, text, modelLines } }
}

// a Topic the user may not view or that is not an inspection Topic, then the gate, asked on every read
async function passFixPromptGate(
	userId: string,
	topicId: string,
): Promise<{ outcome: "allowed"; inspectionKind: InspectionKind } | FixPromptRefusal> {
	const topic = await loadViewableTopic(userId, topicId)
	if (!isInspectionTopic(topic)) {
		return { outcome: "notFound" }
	}

	// the gate
	const isFixPromptReadAllowed = await isAllowed(userId, "fixPrompt:read", topic)
	return isFixPromptReadAllowed
		? { outcome: "allowed", inspectionKind: topic.inspectionKind }
		: { outcome: "forbidden" }
}

// A compatibility review asks for a plan before editing, even when the review itself is straightforward.
function needsMigrationPlan({ finding, fixEffort }: FixPromptFinding): boolean {
	if (finding.packageChange?.migrationEntries?.length) {
		return true
	}
	// Repair an installed problem independently of a possible upgrade.
	if (finding.skillEntries?.length && !finding.packageChange) {
		return false
	}
	return finding.findingType === "reviewPackageChange" || fixEffort === "large"
}

// Keep the action evidence and the selected issue ids together.
type PackageChangePublication = Awaited<ReturnType<typeof readPublishedPackageChangeData>>
type PackageChangeSelection = {
	publication: PackageChangePublication
	actions: InspectionPackageChange[]
	findingIds: string[]
}

async function selectPackageChangeActions(topicId: string, query = "", filters = ""): Promise<PackageChangeSelection> {
	// The first matching action establishes each issue’s position in the export limit.
	const publication = await readPublishedPackageChangeData(topicId)
	const actions = selectInspectionPackageChanges(
		publication.page.inspectionPackageChanges,
		query,
		filters.split(",").filter(Boolean),
	)
	const findingIds = actions.flatMap((row) => (row.inspectionFindingId ? [row.inspectionFindingId] : []))
	return {
		publication,
		actions,
		findingIds: [...new Set(findingIds)].slice(0, MAX_FIX_PROMPT_EXPORT_INSPECTION_FINDINGS),
	}
}

function selectedPromptFindings(issues: FixPromptFinding[], selection: PackageChangeSelection): FixPromptFinding[] {
	// Only expand actions for findings returned by the status, subject and inspection filters.
	const issuesById = new Map(issues.map((issue) => [issue.finding.id, issue]))
	const includedActions = new Set<string>()
	const findings: FixPromptFinding[] = []

	// each action once, if the filters kept its issue
	for (const action of selection.actions) {
		const issue = action.inspectionFindingId && issuesById.get(action.inspectionFindingId)
		if (!issue) {
			continue
		}

		// an action already added is skipped
		const actionId = action.packageChangeActionId ?? issue.finding.id
		if (includedActions.has(actionId)) {
			continue
		}

		// the action's prompt finding, if its published evidence still matches the issue
		const promptFinding = toPackageChangePromptFinding(issue, action, selection.publication)
		if (promptFinding) {
			includedActions.add(actionId)
			findings.push(promptFinding)
		}
	}
	return findings
}

function toPackageChangePromptFinding(
	issue: FixPromptFinding,
	action: InspectionPackageChange,
	publication: PackageChangePublication,
): FixPromptFinding | undefined {
	// A list saved before action IDs used one finding per action.
	if (!action.packageChangeActionId) {
		return issue
	}

	// the action's published fix, first call site, and snapshot commit, which must still name the issue's code
	const fix = publication.fixGuidanceByPackageChangeActionId[action.packageChangeActionId]
	const site = action.packageCallSites[0]
	const commitSha = publication.page.packageInspectionSnapshot?.commitSha

	// no prompt finding if any is missing or the call site names other code
	const isIssueCode = site?.filePath === issue.finding.filePath && site?.symbolName === issue.finding.symbolName
	if (!fix || !site || !commitSha || !isIssueCode) {
		return
	}
	// The next comparison can update the issue while the last successful list is still visible.
	const permalink = issue.finding.permalink.replace(/\/blob\/[^/]+\//, `/blob/${commitSha}/`)
	return {
		finding: {
			...issue.finding,
			packageChange: action,
			fix,
			title: action.packageChangeSummary,
			mechanism: action.packageChangeReason,
			permalink,
			startLine: site.line,
			endLine: site.line,
			focusLine: site.line,
			lastSeenCommitSha: commitSha,
			lastSeenCommitSubject: publication.commitSubject,
		},
		fixSketch: null,
		fixEffort: action.isPackageMigrationPlanRequired
			? "large"
			: issue.finding.findingType === "reviewPackageChange"
				? "medium"
				: "small",
	}
}

// Include each published migration in Fix all without losing standalone issues or changing the export limit.
async function withMigrationEntries(topicId: string, issues: FixPromptFinding[]) {
	if (!issues.length) {
		return issues
	}
	const selection = await selectPackageChangeActions(topicId)
	const expanded = selectedPromptFindings(issues, selection)
	const byIssue = Map.groupBy(expanded, (issue) => issue.finding.id)
	// Preserve the original issue when it has no assisted migration.
	return issues.flatMap((issue) => {
		const actions = byIssue.get(issue.finding.id)
		return actions?.some((item) => item.finding.packageChange?.migrationEntries?.length) ? actions : [issue]
	})
}

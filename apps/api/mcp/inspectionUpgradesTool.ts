import type { InspectionPackageChangePage } from "@carlnotes/contracts/inspectionFindings"
import {
	packageChangeKinds,
	packageChangeSortOptions,
	selectInspectionPackageChanges,
	toCurrentPackageVersionLabel,
} from "@carlnotes/contracts/inspectionPackageChanges"
import { toUntrustedFence } from "@carlnotes/models/prompts/write"
import { z } from "zod"
import { readInspectionPackageChanges } from "../inspection/inspectionPackageChanges"
import { fencedMigrationEntries } from "./inspectionSkillEvidence"
import { loadVisibleTopic, MCP_PAGE_MAX_CHARS, REPOSITORY_TEXT_NOTICE, toToolTopicId } from "./results"
import { type RegisterToolsOptions, toJsonResult, toPageResult, topicIdArgument, toTextResult } from "./toolShapes"

/** Read one authorized page of package changes on a Tech Stack Topic. */
export function registerReadInspectionUpgradesTool(registerToolsOptions: RegisterToolsOptions): void {
	const { mcpServer, toolCaller, routeTopicId } = registerToolsOptions
	mcpServer.registerTool(
		"read_inspection_upgrades",
		{
			title: "Read Tech Stack changes",
			description:
				"List Carl's dependency changes, release notes and adoption actions for a visible CarlNotes Tech Stack Health Code Inspection.",
			inputSchema: {
				topic_id: topicIdArgument,
				search: z.string().max(200).optional(),
				kinds: z.array(z.enum([...packageChangeKinds, "Deprecated calls in this repo"])).optional(),
				sort: z.enum(packageChangeSortOptions).optional(),
				offset: z.number().int().nonnegative().optional(),
			},
			annotations: {
				title: "Read Tech Stack changes",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ topic_id, search, kinds, sort, offset = 0 }) => {
			// recheck the bound Topic on every page
			const toolTopicId = toToolTopicId(routeTopicId, topic_id ?? null)
			if ("rejection" in toolTopicId) {
				return toTextResult(toolTopicId.rejection, true)
			}
			const topic = await loadVisibleTopic(toolCaller, toolTopicId.topicId)
			if (topic?.inspectionKind !== "upgrades") {
				return toPageResult(null)
			}

			// the package changes that match the search, kinds, and sort
			const { inspectionPackageChanges, isPackageCoverageIncomplete, packageInspectionSnapshot } =
				await readInspectionPackageChanges(topic.id)
			const packageChanges = selectInspectionPackageChanges(inspectionPackageChanges, search, kinds, sort)
			return toInspectionUpgradesPage(packageChanges, offset, {
				packageInspectionSnapshot,
				isPackageCoverageIncomplete,
			})
		},
	)
}

// bound a page after fencing the untrusted text and adding the snapshot
function toInspectionUpgradesPage(
	packageChanges: ReturnType<typeof selectInspectionPackageChanges>,
	offset: number,
	{
		packageInspectionSnapshot,
		isPackageCoverageIncomplete,
	}: Pick<InspectionPackageChangePage, "packageInspectionSnapshot" | "isPackageCoverageIncomplete">,
): ReturnType<typeof toJsonResult> {
	const fence = toUntrustedFence()
	const page = packageChanges.slice(offset, offset + 10).map((packageChange) => ({
		...packageChange,
		migrationEntries: fencedMigrationEntries(packageChange.migrationEntries, fence),
		currentPackageVersionLabel: toCurrentPackageVersionLabel(packageChange),
		packageName: fence(packageChange.packageName),
		...(packageChange.replacementPackageName
			? { replacementPackageName: fence(packageChange.replacementPackageName) }
			: {}),
		packageEvidenceUrl: fence(packageChange.packageEvidenceUrl),
		...(packageChange.packageRepositoryUrl ? { packageRepositoryUrl: fence(packageChange.packageRepositoryUrl) } : {}),
		packageChangeSummary: fence(packageChange.packageChangeSummary),
		packageChangeReason: fence(packageChange.packageChangeReason),
		declaringWorkspacePaths: packageChange.declaringWorkspacePaths.slice(0, 20).map((path) => fence(path)),
		packageCallSites: packageChange.packageCallSites.slice(0, 20).map((site) => ({
			...site,
			filePath: fence(site.filePath),
			symbolName: fence(site.symbolName),
			api: fence(site.api),
			...(site.subpath ? { subpath: fence(site.subpath) } : {}),
		})),
		packageCallSiteCount: packageChange.packageCallSites.length,
	}))
	// include the notice, snapshot and next offset in the serialized response budget
	const pageMetadata = { packageInspectionSnapshot, isPackageCoverageIncomplete, notice: REPOSITORY_TEXT_NOTICE }
	const items = []
	for (const change of page) {
		// check each whole action with its actual page metadata
		const nextOffsetCandidate = offset + items.length + 1
		const candidatePage = {
			...pageMetadata,
			items: [...items, change],
			nextOffset: nextOffsetCandidate < packageChanges.length ? nextOffsetCandidate : null,
		}
		if (JSON.stringify(candidatePage).length <= MCP_PAGE_MAX_CHARS) {
			items.push(change)
			continue
		}
		// preserve an actionable identity if a single change exceeds the page budget
		if (!items.length) {
			items.push({
				isTruncated: true,
				packageName: fence(packageChanges[offset]?.packageName.slice(0, 200) ?? ""),
				inspectionFindingId: change.inspectionFindingId,
				packageChangeActionId: change.packageChangeActionId,
			})
		}
		break
	}
	// resume at the first change the caller has not received
	const nextOffset = offset + items.length
	return toJsonResult({ ...pageMetadata, items, nextOffset: nextOffset < packageChanges.length ? nextOffset : null })
}

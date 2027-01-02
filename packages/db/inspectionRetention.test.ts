// make every new Inspection field earn an explicit retention decision
import { afterEach, expect, test } from "bun:test"
import { getTableColumns } from "drizzle-orm"
import { restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"
import { db } from "./index"
import { clearTopicInspectionContent } from "./inspectionRetention"
import { inspections } from "./schema/inspections"

afterEach(restoreConnectionPool)

test("the retained Inspection keeps only accounting, grades and operational fields for every kind", async () => {
	const clearedInspectionFields = [
		"reportGaps",
		"emailState",
		"resumedFrom",
		"readEvidence",
		"skillsUsed",
		"inspectionPackageChanges",
		"commitSubject",
		"privateModulePaths",
		"modulePaths",
		"providerModelId",
		"readAlias",
		"readReasons",
		"commitSha",
		"confirmedCommitSha",
		"baseCommitSha",
	]
	const projectedInspectionFields = [
		"githubOwner",
		"provider",
		"providerPause",
		"failureReason",
		"inspectionPayer",
		"repositoryVisibility",
		"readMode",
		"findingCounts",
		"findingUsage",
		"reportCard",
	]
	const retainedInspectionFields = [
		"id",
		"topicId",
		"inspectionKind",
		"trigger",
		"status",
		"stage",
		"isPlatformSponsored",
		"pinnedInspectionModel",
		"credentialVersion",
		"providerPausedAt",
		"customerHoldCents",
		"customerModelCents",
		"readEstimateCents",
		"findingBudgetCents",
		"finderCommittedCents",
		"findingEndedAt",
		"stopRequestedAt",
		"changedBytes",
		"selectionBytes",
		"inspectableBytes",
		"billedUserId",
		"startedByUserId",
		"startedAt",
		"findingsWrittenAt",
		"restartedAt",
		"cost",
		"isPassStoppedAtBudget",
		"inspectedLineCount",
		"progressRevision",
		"inheritedCents",
		"recoveryMetrics",
		"terminalEventSent",
		"outageStartedAt",
		"sourceReadMetrics",
		"stageDurationsMs",
		"createdAt",
		"updatedAt",
	]
	const inspectionColumns = getTableColumns(inspections)
	expect(Object.keys(inspectionColumns).sort()).toEqual(
		[...clearedInspectionFields, ...projectedInspectionFields, ...retainedInspectionFields].sort(),
	)

	// extra top-level and nested properties must leave with evidence, even in otherwise valid JSON
	const inspectionContentMarker = "do not retain"
	const severityCounts = { critical: 1, high: 2, medium: 3, low: 4, prose: inspectionContentMarker }
	const inspectionReportCard = {
		score: 91,
		severityCounts,
		fixedCount: 1,
		dismissedCount: 0,
		subjects: [{ subject: "stackHealth", score: 87, severityCounts, notes: inspectionContentMarker }],
		text: inspectionContentMarker,
	}
	const inspectionFindingUsage = {
		turnCount: 1,
		compactionCount: 2,
		inputTokens: 20,
		cacheReadTokens: 3,
		cacheWriteTokens: 2,
		outputTokens: 7,
		endedLeadSessions: { "claude-opus-5-6/rangeTooLong": 2 },
		policyVersion: 1,
		bySubject: {
			aiCalls: {
				turnCount: 1,
				compactionCount: 0,
				inputTokens: 3,
				outputTokens: 4,
				cacheReadTokens: 5,
				cacheWriteTokens: 0,
				dollars: 0.03,
				scopeBytes: 567,
				scopeFiles: 4,
				filesRead: 3,
				findings: 1,
				privatePath: inspectionContentMarker,
			},
		},
		scanners: { secrets: { version: 1, files: 3, hits: 1, outcome: "hits", value: inspectionContentMarker } },
		extra: inspectionContentMarker,
	}
	const inspectionFindingCounts = {
		newCount: 1,
		fixedCount: 2,
		stillOpenCount: 3,
		reopenedCount: 4,
		extra: inspectionContentMarker,
	}
	const retentionQueries = stubConnectionPool(({ text }) =>
		text.startsWith("select")
			? [
					[
						"inspection",
						true,
						inspectionContentMarker,
						inspectionContentMarker,
						inspectionContentMarker,
						"customer",
						"full",
						"internal",
						inspectionFindingCounts,
						inspectionFindingUsage,
						inspectionReportCard,
					],
				]
			: [],
	)
	await clearTopicInspectionContent(db, "deleted")
	// the projection keeps numeric fields and strips nested text
	const inspectionUpdate = retentionQueries.find(({ text }) => text.startsWith('update "inspections"'))
	expect(JSON.stringify(inspectionUpdate?.values)).not.toContain(inspectionContentMarker)
	expect(JSON.stringify(inspectionUpdate?.values)).toContain("stackHealth")
	expect(JSON.stringify(inspectionUpdate?.values)).toContain("inputTokens")
	// Retain only numeric scope and scanner measurements.
	expect(JSON.stringify(inspectionUpdate?.values)).toContain("scopeBytes")
	expect(JSON.stringify(inspectionUpdate?.values)).toContain("scanners")
	expect(JSON.stringify(inspectionUpdate?.values)).toContain("claude-opus-5-6/rangeTooLong")
	expect(inspectionUpdate?.values).toContain("selected")
	expect(inspectionUpdate?.values).toContain("deleted")
	expect(inspectionUpdate?.text).toContain('"updated_at" = "inspections"."updated_at"')
	// every cleared or narrowed column must be in the same update
	for (const [fieldName, inspectionColumn] of Object.entries(inspectionColumns)) {
		if (clearedInspectionFields.includes(fieldName) || projectedInspectionFields.includes(fieldName)) {
			expect(inspectionUpdate?.text).toContain(`"${inspectionColumn.name}" =`)
		}
	}
})

test("each page of ordinary Inspections needs just one content update and leaves clean rows alone", async () => {
	// two full pages plus one already cleared row
	const inspectionAccountingFields = [null, null, null, "platform", "full", "private", null, null, null]
	let pageNumber = 0
	const retentionQueries = stubConnectionPool(({ text }) => {
		if (!text.startsWith("select")) {
			return []
		}
		// leave a clean sentinel after the last full batch
		pageNumber++
		return pageNumber <= 2
			? Array.from({ length: 100 }, (_, index) => [
					`inspection-${pageNumber}-${index}`,
					true,
					...inspectionAccountingFields,
				])
			: [["clean", false, ...inspectionAccountingFields]]
	})

	// the two statements must keep the Topic scope and avoid rewriting valid metrics
	await clearTopicInspectionContent(db, "deleted")
	const inspectionUpdates = retentionQueries.filter(({ text }) => text.startsWith('update "inspections"'))
	expect(inspectionUpdates).toHaveLength(2)
	// the id filter must never pick up the sentinel
	for (const inspectionUpdate of inspectionUpdates) {
		expect(inspectionUpdate.values).toContain("deleted")
		expect(inspectionUpdate.values).not.toContain("clean")
		expect(inspectionUpdate.text).not.toContain("report_card")
	}
})

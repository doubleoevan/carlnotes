import { inspectionSelectionPrice } from "@carlnotes/contracts/inspectionEstimates"
import type { InspectionWorkspaceRequests } from "../hooks/useInspectionWorkspaces"
// the stories' inspection Topic page: a repository line in four states, three findings in three statuses, the latest
// Inspection's counts, and a findings list state whose calls change nothing, so every story renders without the api

import {
	INSPECTION_FINDINGS_LIST_PAGE_SIZE,
	type InspectionFinding,
	type InspectionIssueType,
	toInspectionFilterCounts,
} from "@carlnotes/contracts/inspectionFindings"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import type { InspectionRepositoryLineData } from "@carlnotes/contracts/inspectionRepositories"
import { FINDING_TYPE_SUBJECTS, type InspectionSubject, inspectionGapLabels } from "@carlnotes/contracts/inspections"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { useState } from "react"
import type { InspectionFindingsState } from "../hooks/useInspectionFindings"
import {
	DEFAULT_FINDING_STATUS_FILTERS,
	toFilterStatuses,
	toToggledInspectionFindingStatusFilters,
} from "./inspectionFindingFilters"

// the repository line after an Inspection, with two of its five workspaces picked, and the same repository while one
// reads its code
export const INSPECTION_STORY_REPOSITORY: InspectionRepositoryLineData = {
	githubOwner: "roastery-labs",
	githubName: "bean-market",
	commitSha: "4f2a9c1d7e3b5a8f0c6d2e4b1a9f7c3e5d8b0a2c",
	inspectionStatus: "succeeded",
	pauseReason: null,
	failureReason: null,
	modulePaths: ["apps/storefront", "apps/checkout-api"],
	moduleCount: 5,
}
export const INSPECTION_STORY_RUNNING_REPOSITORY: InspectionRepositoryLineData = {
	...INSPECTION_STORY_REPOSITORY,
	inspectionStatus: "running",
}

// the fields that make a story's Topic an inspection Topic for its editor: its name, the kind, the repository line, a
// month's cost, and the counts its delete line names
export const INSPECTION_STORY_TOPIC_FIELDS = {
	name: "Bean Market Performance",
	inspectionKind: "performance",
	inspectionRepository: INSPECTION_STORY_REPOSITORY,
	monthCostDollars: 107.6,
	inspectionCounts: { inspectionFindingCount: 14, inspectionCount: 3 },
} satisfies Partial<TopicResponse>

// the repository paused because it went private or was deleted, and one whose last Inspection failed at the admin's
// recording pause, which its editors read as a plain failure
export const INSPECTION_STORY_PAUSED_REPOSITORY: InspectionRepositoryLineData = {
	...INSPECTION_STORY_REPOSITORY,
	pauseReason: "unavailable",
}
export const INSPECTION_STORY_FAILED_REPOSITORY: InspectionRepositoryLineData = {
	...INSPECTION_STORY_REPOSITORY,
	inspectionStatus: "failed",
	failureReason: "recordingPaused",
}

// one finding's fields, which each story finding changes in part
const STORY_FINDING: InspectionFinding = {
	id: "finding-1",
	findingType: "nPlusOneQuery",
	filePath: "apps/checkout-api/src/orders.ts",
	symbolName: "loadOrderTotals",
	startLine: 12,
	endLine: 30,
	focusLine: 18,
	title: "Cart totals read each product in its own query",
	mechanism: "Each order line reads its product in its own query, so a cart of 40 lines makes 41 round trips.",
	fix: "Read the cart's products in one query by id, then join them to the lines in memory.",
	impact: "high",
	status: "open",
	issueDismissalReason: null,
	note: null,
	rating: null,
	isNotInspected: false,
	isNew: true,
	lastSeenCommitSha: INSPECTION_STORY_REPOSITORY.commitSha ?? "",
	lastSeenAt: "2026-11-30T09:00:00.000Z",
	permalink: "https://github.com/roastery-labs/bean-market/blob/4f2a9c1/apps/checkout-api/src/orders.ts#L12-L26",
}

// an open finding, a reopened one in a file the latest Inspection left out, and a dismissed one
const INSPECTION_STORY_FINDINGS: InspectionFinding[] = [
	STORY_FINDING,
	{
		...STORY_FINDING,
		id: "finding-2",
		findingType: "unboundedQuery",
		title: "Search loads the whole catalog before it pages",
		filePath: "apps/catalog/src/search.ts",
		symbolName: "searchBeans",
		startLine: 44,
		endLine: 44,
		focusLine: 44,
		permalink: "https://github.com/roastery-labs/bean-market/blob/4f2a9c1/apps/catalog/src/search.ts#L44-L44",
		mechanism: "The search reads every matching bean before it pages them, so a broad term loads the whole catalog.",
		status: "reopened",
		isNotInspected: true,
		isNew: false,
	},
	{
		...STORY_FINDING,
		id: "finding-3",
		findingType: "synchronousIoOnHotPath",
		title: null,
		rating: "up",
		filePath: "apps/checkout-api/src/invoices.ts",
		symbolName: "renderInvoicePdf",
		startLine: 70,
		endLine: 96,
		focusLine: 80,
		permalink: "https://github.com/roastery-labs/bean-market/blob/4f2a9c1/apps/checkout-api/src/invoices.ts#L73-L87",
		mechanism: "The PDF renders on the request's thread, so every checkout waits for it.",
		status: "dismissed",
		issueDismissalReason: "wontFix",
		isNew: false,
	},
]

/**
 * Returns a findings list state with the story findings, whose calls change nothing, with the fields a story sets.
 */
export function toStoryFindingsState(fields: Partial<InspectionFindingsState> = {}): InspectionFindingsState {
	return {
		filters: ["actionable", "fixedUnverified", "fixed", "dismissed"],
		filterCounts: toInspectionFilterCounts(
			(fields.findings ?? INSPECTION_STORY_FINDINGS).map((f) => ({
				status: f.status,
				types: f.findingType === "unknown" ? [] : [FINDING_TYPE_SUBJECTS[f.findingType]],
				count: 1,
			})),
		),
		pageNumber: 1,
		pageSize: INSPECTION_FINDINGS_LIST_PAGE_SIZE,
		pageCount: 3,
		findings: INSPECTION_STORY_FINDINGS,
		counts: { newCount: 1, fixedCount: 2, stillOpenCount: 0, reopenedCount: 1 },
		canReadFixPrompts: true,
		canUpdateInspectionFindings: true,
		isLoading: false,
		updatingFindingId: null,
		errorLine: null,
		// the calls change nothing
		toggleFilter: () => undefined,
		showSubject: () => undefined,
		openPage: () => undefined,
		updateFinding: async () => undefined,
		rateFinding: async () => undefined,
		...fields,
	}
}

// the more severe issue was last seen before the smaller one
const QUALITY_SORT_FINDINGS = [
	{
		...STORY_FINDING,
		findingType: "duplicateLogic",
		title: "Two checkout paths calculate different totals",
		mechanism: "The checkout and refund paths maintain separate discount calculations.",
		fix: "Share the discount calculation and test both paths.",
	},
	{
		...STORY_FINDING,
		id: "finding-2",
		findingType: "unnecessaryPassThroughLayer",
		title: "An extra helper forwards the order unchanged",
		mechanism: "A single caller passes its order through a helper that adds no behavior.",
		fix: "Call the order formatter directly.",
		impact: "low",
		lastSeenAt: "2026-12-01T09:00:00.000Z",
	},
] satisfies InspectionFinding[]

// a Security list of one injection issue and one access control issue
const SECURITY_FILTER_FINDINGS = [
	// the injection issue
	{
		...STORY_FINDING,
		findingType: "queryInjection",
		title: "Order search builds its query from the search text",
		mechanism: "A signed-in user's search text joins the order query, so it can read another account's orders.",
		fix: "Pass the search text as a bound parameter and test a search with a quote in it.",
	},
	// the access control issue, of medium impact
	{
		...STORY_FINDING,
		id: "finding-2",
		findingType: "insecureDirectObjectReference",
		title: "Any signed-in user can open another account's invoice",
		mechanism: "The invoice route reads the invoice by its id without checking that it belongs to the account.",
		fix: "Read the invoice by its id and the account's id, and test another account's request.",
		impact: "medium",
	},
] satisfies InspectionFinding[]

// Pair a credited fix with a partial one so both clients exercise the silent state.
export const SECURITY_PROOF_STORY = toStoryFindingsState({
	findings: SECURITY_FILTER_FINDINGS.map((issue, index) => ({
		...issue,
		status: "fixed",
		isNew: false,
		proofTest: index ? { coverage: "all" } : { coverage: "some", missingCaseIndexes: [1] },
	})),
	counts: { newCount: 0, fixedCount: 2, stillOpenCount: 0, reopenedCount: 0 },
	pageCount: 1,
})

// each kind's story list
const FILTER_STORY_FINDINGS = {
	performance: INSPECTION_STORY_FINDINGS,
	quality: QUALITY_SORT_FINDINGS,
	security: SECURITY_FILTER_FINDINGS,
}

/**
 * Exercises the status and issue type filters and the shared issue sort without making an API request.
 */
export function useInspectionIssueFiltersStory(
	filterStoryKind: keyof typeof FILTER_STORY_FINDINGS,
): InspectionFindingsState {
	// Apply the status and issue type together before sorting.
	const [filters, setFilters] = useState(DEFAULT_FINDING_STATUS_FILTERS)
	const statuses = toFilterStatuses(filters)
	const filterStoryFindings: InspectionFinding[] = FILTER_STORY_FINDINGS[filterStoryKind]

	// the sort, the picked issue types, and the subject a report row opens, then the issues they keep
	const [sort, setSort] = useState<"rank" | "recent">("rank")
	const [issueTypes, setIssueTypes] = useState<InspectionIssueType[]>([])
	const [subject, setSubject] = useState<InspectionSubject>()
	const inspectionFindings = filterStoryFindings.filter(
		({ findingType, status }) =>
			(!statuses || statuses.includes(status)) &&
			(!issueTypes.length || (findingType !== "unknown" && issueTypes.includes(FINDING_TYPE_SUBJECTS[findingType]))),
	)
	return toStoryFindingsState({
		filterCounts: toInspectionFilterCounts(
			filterStoryFindings.map((f) => ({
				status: f.status,
				types: f.findingType === "unknown" ? [] : [FINDING_TYPE_SUBJECTS[f.findingType]],
				count: 1,
			})),
			statuses,
			issueTypes,
		),
		filters,
		toggleFilter: (filter) => setFilters((current) => toToggledInspectionFindingStatusFilters(current, filter)),
		sort,
		setSort,
		subject,
		issueTypes,
		setIssueTypes: (types) => {
			setSubject(undefined)
			setIssueTypes(types)
		},
		showSubject: (value) => {
			setSubject(value)
			setIssueTypes(value ? [value] : [])
		},
		findings: sort === "recent" ? inspectionFindings.reverse() : inspectionFindings,
		pageCount: 1,
		counts: null,
	})
}

// Both Storybooks render the same adoption and replacement without fetching a repository.
// The report shows both a package and a workspace with incomplete evidence.
export const STORY_PACKAGE_COVERAGE_GAPS = [
	{ packageName: "@babel/parser", packageCoverageReason: "Reached the GitHub history limit of 300 releases." },
	{ filePath: "packages/ui/package.json", packageCoverageReason: "Couldn’t parse the package manifest." },
]

const packageFeature: InspectionPackageChange = {
	packageName: "page-kit",
	installedPackageVersion: "1.0.0",
	latestStablePackageVersion: "1.2.0",
	targetPackageVersion: "1.1.0",
	packageVersionPublishedAt: "2026-10-01",
	declaringWorkspacePaths: ["apps/web", "apps/mobile"],
	packageCallSites: [
		{
			filePath: "apps/web/src/pages/orders/history/exportCustomerOrderHistory.ts",
			symbolName: "exportOrders",
			line: 32,
			api: "page",
		},
	],
	packageChangeKinds: ["New features"],
	packageChangeReason: "The export can read orders one page at a time.",
	packageChangeSummary: "Stream results with page()",
	packageEvidenceUrl: "https://github.com/example/page-kit/releases/tag/v1.1.0",
	packageChangeImpactScore: 12,
	isPackageMigrationPlanRequired: false,
	inspectionFindingId: "feature",
}
const INSPECTION_STORY_PACKAGE_CHANGES: InspectionPackageChange[] = [
	packageFeature,
	{
		...packageFeature,
		packageName: "date-kit",
		declaringWorkspacePaths: ["apps/web"],
		installedPackageVersion: "2.0.0",
		targetPackageVersion: undefined,
		replacementPackageName: "calendar-kit",
		replacementPackageVersion: "3.0.0",
		latestStablePackageVersion: "2.1.0",
		packageVersionPublishedAt: "2026-11-01",
		packageChangeKinds: ["Replacements"],
		isPackageMigrationPlanRequired: true,
		inspectionFindingId: "replacement",
		packageCallSites: [{ filePath: "apps/web/src/dates.ts", symbolName: "formatDate", line: 12, api: "format" }],
		packageChangeSummary: "Replace date-kit with calendar-kit",
		packageChangeReason: "The maintainer retired date-kit and named calendar-kit as its successor.",
		packageEvidenceUrl: "https://www.npmjs.com/package/date-kit",
		packageRepositoryUrl: "https://github.com/example/date-kit",
	},
	// a Go module outside GitHub. the module's name links to the go.mod of the workspace that declares the module
	{
		...packageFeature,
		ecosystem: "go",
		packageName: "example.com/freight/router/v5",
		declaringWorkspacePaths: ["services/gateway"],
		installedPackageVersion: "v5.1.0",
		targetPackageVersion: "v6.0.0",
		latestStablePackageVersion: "v6.0.0",
		packageVersionPublishedAt: "2026-11-15",
		packageChangeKinds: ["Breaking changes"],
		isPackageMigrationPlanRequired: true,
		inspectionFindingId: "goNextMajor",
		packageCallSites: [
			{ filePath: "services/gateway/cmd/server/main.go", symbolName: "main", line: 18, api: "NewRouter" },
		],
		packageChangeSummary: "example.com/freight/router/v5 moves to example.com/freight/router/v6 at v6.0.0.",
		packageChangeReason:
			"Version v6.0.0 has a module path of its own, so every import of example.com/freight/router/v5 changes.",
		packageEvidenceUrl: "https://pkg.go.dev/example.com/freight/router/v6",
	},
	// a package of a Gradle project with no lockfile. its version shows as declared
	{
		...packageFeature,
		ecosystem: "maven",
		packageName: "com.example.orders:order-kit",
		declaringWorkspacePaths: ["services/worker"],
		declarationPath: "services/worker/build.gradle.kts",
		declarationLine: 14,
		installedPackageVersion: "2.19.0",
		isDeclaredPackageVersion: true,
		targetPackageVersion: "2.23.1",
		latestStablePackageVersion: "2.23.1",
		packageVersionPublishedAt: "2026-12-13",
		inspectionFindingId: "gradleFeature",
		packageCallSites: [
			{
				filePath: "services/worker/src/main/kotlin/com/example/orders/OrderFileReader.kt",
				symbolName: "OrderMapper.readTree",
				line: 18,
				api: "readTree",
			},
		],
		packageChangeSummary: "Stream a large order file with readTree()",
		packageChangeReason: "The worker can read an order file without loading all of it at once.",
		packageEvidenceUrl: "https://github.com/example/order-kit/releases/tag/2.23.1",
	},
]

/**
 * Exercises package actions and a deprecation verified at the package's declaration in the same Issues table.
 */
export function useTechStackStoryState(state: InspectionFindingsState): InspectionFindingsState {
	const controls = useInspectionIssueFiltersStory("performance")
	const types = controls.issueTypes ?? []
	const changes = state.inspectionPackageChanges ?? [
		...INSPECTION_STORY_PACKAGE_CHANGES,
		{
			...packageFeature,
			inspectionFindingId: "deprecation",
			targetPackageVersion: undefined,
			packageChangeKinds: ["Deprecations"] as InspectionPackageChange["packageChangeKinds"],
			packageChangeSummary: "page-kit 1.0.0 is deprecated.",
			packageChangeReason: "The author retired this version.",
			packageCallSites: [],
		},
	]
	const shown = changes.filter(
		(row) =>
			controls.filters.includes("actionable") &&
			(!types.length || row.packageChangeKinds.some((kind) => types.includes(kind))),
	)
	if (controls.sort === "recent") {
		shown.reverse()
	}
	const inspectionFindings = shown.flatMap((change) =>
		change.inspectionFindingId
			? [
					{
						...STORY_FINDING,
						id: change.inspectionFindingId,
						title: change.packageChangeSummary,
						mechanism: change.packageChangeReason,
						fix: toStoryFix(change),
						findingType: change.packageChangeKinds.includes("Deprecations")
							? ("reviewPackageChange" as const)
							: change.replacementPackageName
								? ("replacePackage" as const)
								: ("adoptPackageFeature" as const),
					},
				]
			: [],
	)
	return {
		...controls,
		filterCounts: toInspectionFilterCounts(
			changes.map((change) => ({ status: "open", types: change.packageChangeKinds, count: 1 })),
			toFilterStatuses(controls.filters),
			types,
		),
		isPackageCoverageIncomplete: state.isPackageCoverageIncomplete,
		findings: inspectionFindings,
		inspectionPackageChanges: shown,
		packageInspectionSnapshot: {
			date: "2026-12-08",
			repository: INSPECTION_STORY_REPOSITORY,
			commitSha: INSPECTION_STORY_REPOSITORY.commitSha,
		},
		counts: null,
		pageCount: 1,
	}
}

// the story's fix for a change with no version to move to, a Go module with a new path, a Gradle project with no
// lockfile or a package with a new version
function toStoryFix(packageChange: InspectionPackageChange): string {
	if (!packageChange.targetPackageVersion) {
		return "Check the migration guide and verify runtime compatibility before changing this dependency."
	}

	// a new major version of a Go module has a path of its own
	if (packageChange.ecosystem === "go") {
		return "Change each import of example.com/freight/router/v5 to example.com/freight/router/v6. In services/gateway, run `go get example.com/freight/router/v6@v6.0.0`, `go mod tidy`, `go build ./...` and `go test ./...`."
	}

	// the build file declares the version, and no lockfile confirms what Gradle installs
	if (packageChange.ecosystem === "maven") {
		return "Move com.example.orders:order-kit to 2.23.1. Set 2.23.1 in the declaration at `services/worker/build.gradle.kts:14`, which decides the version. In `services/worker`, run `./gradlew build`. 2.19.0 is the declared version and no gradle.lockfile confirms it. In `services/worker`, `./gradlew dependencyInsight --dependency order-kit` shows what Gradle resolves. An Android module also needs `--configuration releaseRuntimeClasspath`."
	}
	return `Update ${packageChange.packageName} to ${packageChange.targetPackageVersion} and run the workspace tests.`
}

/** The same published report before any episode exists on either client. */
export const INSPECTION_LOG_WITHOUT_EPISODE = {
	id: "inspection-partial",
	startedAt: "2026-12-16T15:00:00Z",
	status: "succeeded" as const,
	failureReason: null,
	commitSha: "215ebd3000000000000000000000000000000000",
	readMode: "full" as const,
	findingCounts: null,
	coverage: [inspectionGapLabels.static, inspectionGapLabels.reader],
	podcastEpisode: null,
}

/** Two pages of the same Inspection log in both component browsers. */
export const PAGED_INSPECTION_LOG = Array.from({ length: 7 }, (_, i) => ({
	...INSPECTION_LOG_WITHOUT_EPISODE,
	id: `inspection-${i}`,
	coverage: undefined,
}))

// Render the same owner draft in both apps without a repository request or a write.
const measuredSelection = {
	inspectableBytes: 27_243_155,
	inspectableFileCount: 4697,
	canUseSharedReads: true,
	defaultInspectionModel: "anthropicStandard",
} as const

export const INSPECTION_WORKSPACE_STORY_REQUESTS: InspectionWorkspaceRequests = {
	readModules: async () => ({
		...measuredSelection,
		modules: [],
		modulePaths: null,
		canEditInspectionModel: true,
		inspectionModel: "anthropicPremium",
	}),
	estimate: async (_, { inspectionModel }) =>
		inspectionSelectionPrice({ ...measuredSelection, inspectionKind: "performance", inspectionModel }),
	save: async () => ({ modulePaths: null, inspectableBytes: measuredSelection.inspectableBytes, pauseReason: null }),
}

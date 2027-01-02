import { expect, test } from "bun:test"
import { MCP_VIEWS } from "@carlnotes/contracts/mcpViews"
import { toReportedPath } from "@carlnotes/contracts/reportedPath"
import { toReportedEvent, visitProperties } from "@carlnotes/contracts/visitAnalytics"

// read the published table as individual cells
const telemetryInventory = await Bun.file(new URL("../apps/docs/telemetry-coverage.md", import.meta.url)).text()
const inventoryRows = telemetryInventory
	.split("\n")
	.filter((inventoryLine) => inventoryLine.startsWith("| "))
	.map((inventoryLine) => inventoryLine.split("|").map((inventoryCell) => inventoryCell.trim()))

// extract names from the guide and discover files independently
const inventoryNames = (inventoryText: string): string[] =>
	Array.from(inventoryText.matchAll(/`([^`]+)`/g), (identifierMatch) => identifierMatch[1] ?? "")
const listFiles = (searchDirectory: string, filePattern: string): string[] =>
	Array.from(new Bun.Glob(filePattern).scanSync({ cwd: searchDirectory, onlyFiles: true }))

// convert file routes to their public path shapes
const toScreenRoute = (sourceFile: string): string =>
	(
		"/" +
		// replace layout and parameter syntax with reportable segments
		sourceFile
			.replace(/\.tsx$/, "")
			.replace(/^_layout\/(?:_signedIn\/)?|^\(tabs\)\//, "")
			.replace(/_?\./g, "/")
			.replace(/\$(\w+)|\[(\w+)\]/g, ":$1$2")
	).replace(/\/index$/, "") || "/"

test("each shipped screen and document has one inventory entry", () => {
	// expand shared rows separately for the two clients
	for (const [platformLabel, searchDirectory] of [
		["Web", "apps/web/src/routes"],
		["Mobile", "apps/mobile/app"],
	] as const) {
		const screenRoutes = listFiles(searchDirectory, "**/*.tsx")
			.filter((sourceFile) => !/(^|\/)(-|__root|_layout\.|_signedIn\.|storybook\.)/.test(sourceFile))
			.map(toScreenRoute)
		const documentedRoutes = inventoryRows.flatMap(([, inventoryCell]) =>
			(inventoryCell ?? "")
				.split(" · ")
				.flatMap((routeGroup) => (routeGroup.startsWith(`${platformLabel} \``) ? inventoryNames(routeGroup) : [])),
		)
		expect(documentedRoutes.sort()).toEqual(screenRoutes.sort())
	}

	// expand the path prefix on each documentation group
	const docsRoutes = listFiles("apps/docs/src/content/docs", "**/*.md*").map(
		(routePath) => `/docs/${routePath.replace(/\.mdx?$/, "")}`,
	)
	const documentedDocsRoutes = inventoryRows.flatMap(([, inventoryCell]) => {
		if (!inventoryCell?.startsWith("Docs •")) {
			return []
		}

		// expand the grouped documentation paths
		const [routePrefix, ...pagePaths] = inventoryNames(inventoryCell)
		return pagePaths.map((pagePath) => routePrefix + pagePath)
	})
	expect(documentedDocsRoutes.sort()).toEqual(docsRoutes.sort())

	// verify the final visit payload for each public Starlight page
	for (const pagePath of docsRoutes) {
		const expectedPath = pagePath === "/docs/index" ? "/docs" : pagePath
		for (const eventName of ["$pageview", "$pageleave"]) {
			const pageProperties = { $pathname: `${pagePath}/?q=private` }
			expect(toReportedEvent({ event: eventName, properties: pageProperties })?.properties.$pathname).toBe(expectedPath)
		}
	}

	// compare the registered MCP views with their inventory row
	const mcpViews = inventoryRows
		.find(([, inventoryCell]) => inventoryCell?.startsWith("MCP UI resource read"))?.[1]
		?.split(" • ")[1]
	expect(mcpViews?.split(", ").sort()).toEqual([...MCP_VIEWS].sort())
})

test("every exported workflow including the older alias has a terminal event", async () => {
	// discover the workflows independently of the worker sink
	const workflowsDirectory = "apps/worker/workflows"
	const workflowExports: string[] = []
	for (const sourceFile of listFiles(workflowsDirectory, "*.ts").filter(
		(sourceFile) => !sourceFile.includes(".test."),
	)) {
		const workflowSource = await Bun.file(`${workflowsDirectory}/${sourceFile}`).text()
		for (const sourceMatch of workflowSource.matchAll(
			/export async function (\w+Workflow|summarizePersonalSourcesContext|receivePersonalSourcesEmail|processAttachment)\b| as (distillPersonalSourcesContext)\b/g,
		)) {
			workflowExports.push(sourceMatch[1] ?? sourceMatch[2] ?? "")
		}
	}

	// require a terminal event for every workflow row
	const workflowRows = inventoryRows.filter(([, inventoryCell]) => inventoryCell?.startsWith("Temporal "))
	for (const inventoryRow of workflowRows) {
		expect(inventoryRow[2]).toContain("`workflow_finished`")
	}

	// reject missing workflows and stale aliases
	const documentedWorkflows = workflowRows.flatMap(([, inventoryCell]) => inventoryNames(inventoryCell ?? ""))
	expect(documentedWorkflows.sort()).toEqual(workflowExports.sort())
	expect(documentedWorkflows.slice(1)).not.toEqual(workflowExports)
	expect([...documentedWorkflows, "staleWorkflow"]).not.toEqual(workflowExports)
})

test("each schedule matches its UTC monitor and both check-ins", async () => {
	// keep the Northflank and hosted runner clocks in step with the guide
	const jobSource = await Bun.file("apps/worker/runMonitoredJob.ts").text()
	const monitorSource = await Bun.file("apps/worker/scheduledCheckIn.ts").text()
	const expectedSchedules = Array.from(
		jobSource.matchAll(/type: "crontab", value: "([^"]+)"/g),
		(sourceMatch) => sourceMatch[1] ?? "",
	)

	// compare each scheduled workflow with its monitor
	for (const sourceFile of listFiles(".github/workflows", "*.yml")) {
		const workflowYaml = await Bun.file(`.github/workflows/${sourceFile}`).text()
		const jobName = sourceFile.replace(".yml", "")
		for (const [, cronExpression] of workflowYaml.matchAll(/- cron: "([^"]+)"/g)) {
			expectedSchedules.push(cronExpression ?? "")
			expect(monitorSource).toContain(`"${cronExpression}"`)

			// check for paired check-ins and unconditional scheduled cleanup
			expect(workflowYaml).toContain(`scheduledCheckIn.ts ${jobName} start`)
			expect(workflowYaml).toContain(`scheduledCheckIn.ts ${jobName} finish`)
			expect(workflowYaml).toContain("always() && github.event_name == 'schedule'")
		}
	}

	// compare all UTC schedules with the inventory
	expect(
		inventoryRows
			.flatMap(([, inventoryCell]) => (inventoryCell?.endsWith(" UTC") ? inventoryNames(inventoryCell) : []))
			.sort(),
	).toEqual(expectedSchedules.sort())
})

test("one four-column table declares the new event names and every share destination", async () => {
	// compare each literal event against the contract, including the named page rows
	expect(inventoryRows.filter(([, inventoryCell]) => inventoryCell === "Page, action or operation")).toHaveLength(1)
	for (const inventoryRow of inventoryRows) {
		expect(inventoryRow).toHaveLength(6)
	}

	// resolve each new event against the application contracts
	const analyticsContractSource = (
		await Promise.all(
			["analyticsEvents", "serverAnalyticsEvents"].map((contractName) =>
				Bun.file(`packages/contracts/${contractName}.ts`).text(),
			),
		)
	).join("\n")
	const definedEventNames = new Set(
		Array.from(analyticsContractSource.matchAll(/"(\w+)"/g), (sourceMatch) => sourceMatch[1]),
	)
	for (const [, eventName] of telemetryInventory.matchAll(/\+`(\w+)`/g)) {
		expect(definedEventNames.has(eventName)).toBeTrue()
	}

	// require enabled destinations on both clients and in the outgoing event contract
	const webShareSource = await Bun.file("apps/web/src/components/share/ShareOptions.tsx").text()
	const mobileShareSource = await Bun.file("apps/mobile/src/components/share/ShareTargets.tsx").text()
	const extractShareChannels = (sourceText: string, channelPattern: RegExp): string[] =>
		Array.from(
			sourceText.matchAll(channelPattern),
			(sourceMatch) => sourceMatch[1]?.toLowerCase().replace(".", "_") ?? "",
		).sort()

	// compare the share destinations and reject duplicate rows
	const shareDestinations = extractShareChannels(webShareSource, /label: "([^"]+)"/g)
	expect(shareDestinations).toEqual(extractShareChannels(mobileShareSource, /channel: "([^"]+)"/g))
	expect(new Set(shareDestinations).size).toBe(shareDestinations.length)

	// check that every destination has a permitted property value
	const visitAnalyticsSource = await Bun.file("packages/contracts/visitAnalytics.ts").text()
	for (const shareDestination of shareDestinations) {
		expect(visitAnalyticsSource).toContain(JSON.stringify(shareDestination))
	}
})

// keep the control examples independent of the production field allowlist
const visitActionExamples: Record<string, Record<string, string | number | boolean>> = {
	account_section_opened: { kind: "profile" },
	admin_action: { action: "inspectionWeek", isOpen: false },
	ai_agent_action: { action: "update" },
	auth_action: { action: "failed", method: "email" },
	chat_action: { action: "stop" },
	consent_choice: { isAccepted: false },
	editor_action: { action: "done" },
	skill_action: { action: "copy" },
	email_link_opened: { kind: "unsubscribe" },
	episode_control: { action: "playToggle" },
	explainer_opened: { topicKind: "skill" },
	topic_transfer_viewed: { reader: "visitor" },
	finding_action: { action: "bookmark" },
	fix_prompt_copied: { format: "agentPrompt", part: "Rule", fixGroupCount: 2 },
	fix_prompt_exported: { action: "share" },
	inspection_badge_clicked: { kind: "quality" },
	inspection_badge_copied: { format: "Markdown" },
	inspection_filter_changed: { kind: "issueType" },
	inspection_report_card_viewed: { kind: "security" },
	inspection_skill_opened: { kind: "performance" },
	journal_opened: { kind: "binder" },
	list_action: { action: "page", kind: "journal", page: 1 },
	note_action: { action: "link" },
	note_opened: { mode: "edit" },
	platform_dashboard_result_opened: { window: "day" },
	platform_dashboard_selection_changed: { window: "week", selection: "topicPost", kind: "bar" },
	platform_dashboard_viewed: { window: "week" },
	scan_history_opened: { kind: "inspection" },
	search_result_opened: { kind: "user", rank: 1 },
	search_run: { resultCount: 0 },
	share_row_selected: { row: "invite" },
	sign_in_method_selected: { method: "apple" },
	sign_up_method_selected: { method: "email" },
	social_action: { action: "reaction" },
	source_action: { action: "add" },
	store_action: { action: "manage" },
	topic_post_action: { action: "publish" },
	topic_post_discussion_completed: { objectId: "0123456789abcdef0123", topicId: "fedcba9876543210fedc" },
	topic_post_editor_opened: { kind: "link" },
	topic_widget_copied: { format: "HTML" },
}

// require an explicit decision for events that send only their name
const fieldlessActions = new Set([
	"activity_opened",
	"admin_section_opened",
	"chat_opened",
	"fix_prompt_opened",
	"inspection_detail_opened",
	"inspection_estimate_shown",
	"invite_opened",
	"navigation_failed",
	"profile_section_selected",
	"push_disabled",
	"push_enabled",
	"push_opened",
	"recent_updates_video_completed",
	"recent_updates_video_opened",
	"recent_updates_video_played",
	"team_section_selected",
	"topic_section_selected",
	"topic_widget_link_clicked",
	"topic_widget_subscribe_clicked",
	"web_link_opened",
])

type VisitActionCase = { event: string; platform: string; hasRejectedPrivateFields: boolean }
function checkVisitActionCases(expectedVisitActions: Set<string>, visitActionCases: VisitActionCase[]): boolean {
	// require one positive and negative case for every platform and event
	const testedVisitActions = new Set(
		visitActionCases.map((visitActionCase) => `${visitActionCase.platform}/${visitActionCase.event}`),
	)
	return (
		visitActionCases.length === testedVisitActions.size &&
		testedVisitActions.size === expectedVisitActions.size &&
		visitActionCases.every(
			(visitActionCase) =>
				visitActionCase.hasRejectedPrivateFields &&
				expectedVisitActions.has(`${visitActionCase.platform}/${visitActionCase.event}`),
		)
	)
}

function collectExpectedVisitActions(): Set<string> {
	// collect the visit actions declared in the inventory
	const expectedVisitActions = new Set<string>()
	for (const inventoryRow of inventoryRows) {
		for (const [, eventName] of (inventoryRow[2] ?? "").matchAll(/\+`(visit_\w+)`/g)) {
			// expand each shared action into its two platform cases
			const actionOwner = inventoryRow[3] ?? ""
			const actionPlatforms = actionOwner.startsWith("Both")
				? ["web", "mobile"]
				: [actionOwner.startsWith("Mobile") ? "mobile" : "web"]

			// record one expected case per supported platform
			for (const platform of actionPlatforms) {
				expectedVisitActions.add(`${platform}/${eventName}`)
			}
		}
	}
	return expectedVisitActions
}
test("all new visit actions have a client implementation and positive and negative transport examples", async () => {
	// compare expected actions with the tested client implementations
	const expectedVisitActions = collectExpectedVisitActions()
	const visitActionCases: VisitActionCase[] = []

	// exclude declarations, test sources and stories from the implementation inventory
	const coreSource = await readSources("packages/core")
	for (const platform of ["web", "mobile"]) {
		// require each platform to mount the shared search actions
		const clientSource =
			(await readSources(`apps/${platform}/src`)) + (platform === "mobile" ? await readSources("apps/mobile/app") : "")
		const searchResultsSource = await Bun.file(`apps/${platform}/src/components/search/SearchResultsList.tsx`).text()
		expect(searchResultsSource, platform).toContain("useSearchResult(searchRow.kind, searchResultRank)")
		expect(searchResultsSource, platform).toContain("onOpenTitle={trackSearchResultOpen}")
		expect(searchResultsSource, platform).toContain("onPress={handleSearchResultPress}")
		expect(clientSource, platform).toContain('"visit_search_run"')

		// select the actions owned by this platform
		for (const platformEventKey of expectedVisitActions) {
			if (!platformEventKey.startsWith(`${platform}/`)) {
				continue
			}
			const eventName = platformEventKey.slice(platform.length + 1)

			// follow discussion completion through the player helper shared by both clients
			const actionSource =
				eventName === "visit_topic_post_discussion_completed" ? "toPlayerVisitEvent(" : JSON.stringify(eventName)
			expect(clientSource.includes(actionSource) || coreSource.includes(actionSource), platformEventKey).toBe(true)

			// verify the exact positive payload at the transport boundary
			const actionName = eventName.slice(6)
			const validProperties = visitActionExamples[actionName] ?? {}
			expect(Object.keys(validProperties).length === 0, platformEventKey).toBe(fieldlessActions.has(actionName))
			expect(visitProperties(eventName, validProperties)).toEqual(validProperties)
			expect(toReportedEvent({ event: eventName, properties: validProperties })).toEqual({
				event: eventName,
				properties: validProperties,
			})

			// corrupt each declared field alongside unrelated private data
			const invalidProperties = {
				...Object.fromEntries(Object.keys(validProperties).map((propertyName) => [propertyName, "private"])),
				query: "private",
				user: "private",
				row: "private",
				action: "private",
				format: "private",
				kind: "private",
				rank: -1,
				resultCount: 0.5,
			}
			const filteredEvent = toReportedEvent({ event: eventName, properties: invalidProperties })
			visitActionCases.push({
				platform,
				event: eventName,
				hasRejectedPrivateFields: JSON.stringify(filteredEvent?.properties) === "{}",
			})
		}
	}
	expect(checkVisitActionCases(expectedVisitActions, visitActionCases)).toBe(true)
	expect(
		checkVisitActionCases(
			expectedVisitActions,
			visitActionCases.filter((visitActionCase) => visitActionCase.platform !== "mobile"),
		),
	).toBe(false)
	expect(
		checkVisitActionCases(
			expectedVisitActions,
			visitActionCases.map((visitActionCase) => ({ ...visitActionCase, hasRejectedPrivateFields: false })),
		),
	).toBe(false)
	expect(checkVisitActionCases(expectedVisitActions, [...visitActionCases, ...visitActionCases])).toBe(false)
	expect(checkVisitActionCases(new Set([...expectedVisitActions, "web/unregistered"]), visitActionCases)).toBe(false)
})

async function readSources(sourceRoot: string): Promise<string> {
	const sourceFiles = listFiles(sourceRoot, "**/*.{ts,tsx}").filter(
		(routePath) => !/(?:\.test\.|\.stories\.|\.gen\.|\.d\.ts$)/.test(routePath),
	)
	return (await Promise.all(sourceFiles.map((sourceFile) => Bun.file(`${sourceRoot}/${sourceFile}`).text()))).join("\n")
}

test("each inventory route reaches the shared visit rewrite without dynamic segments", () => {
	// select the web and mobile route rows
	for (const [, inventoryRow] of inventoryRows) {
		if (!/^(Web|Mobile) /.test(inventoryRow ?? "")) {
			continue
		}

		// substitute private path values and check that rewriting is stable
		for (const routePath of inventoryNames(inventoryRow ?? "")) {
			const privatePath = routePath.replace(/:\w+/g, "private")
			const reportedPath = toReportedPath(privatePath)
			expect(reportedPath).not.toContain("private")
			expect(reportedPath).not.toBe("/unknown")
			if (!routePath.includes(":")) {
				expect(reportedPath).toBe(routePath)
			}

			// preserve the same shape after transport filtering
			expect(toReportedPath(reportedPath)).toBe(reportedPath)

			// apply the same privacy rules to each navigation event
			for (const eventName of ["$screen", "$pageview", "$pageleave"]) {
				const reportedEvent = toReportedEvent({
					event: eventName,
					properties: {
						$screen_name: privatePath,
						$pathname: privatePath,
						utm_campaign: "private",
						query: "private",
						$process_person_profile: true,
					},
				})

				// require both outbound navigation fields to retain the route pattern
				expect(reportedEvent?.properties.$process_person_profile).toBe(false)
				expect(reportedEvent?.properties.$screen_name).toBe(reportedPath)
				expect(reportedEvent?.properties.$pathname).toBe(reportedPath)
				expect(JSON.stringify(reportedEvent)).not.toContain("private")
			}
		}
	}
})

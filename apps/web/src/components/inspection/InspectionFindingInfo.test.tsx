import { expect, test } from "bun:test"
import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { FixPromptPanel } from "@carlnotes/core/components/FixPromptDialog"
import { InspectionFindingInfo } from "@carlnotes/core/components/InspectionFindingInfo"
import { InspectionPackageChangeInfo } from "@carlnotes/core/components/InspectionPackageChangeInfo"
import { FIX_PROMPT_STORY_STATES, FIX_PROMPT_STORY_SUBJECT } from "@carlnotes/core/lib/fixPromptDialogStories"
import { INSPECTION_STORY_TOPIC_FIELDS, toStoryFindingsState } from "@carlnotes/core/lib/inspectionTopicPageStories"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderWithRouter } from "../chat/renderWithRouter"
import { TopicInfo } from "../topic/TopicInfo"
import { FIX_PROMPT_DIALOG_ELEMENTS } from "./FixPromptDialog"
import { INSPECTION_FINDING_INFO_ELEMENTS } from "./inspectionFindingElements"

test("an inspection popup omits the Clipboard footer and the default read label", async () => {
	const topic = toTestTopicResponse({
		owner: { userId: "user-1", username: "CoffeeReader", avatarSource: "generated", avatarVersion: null },
		visibility: "private",
		findings: [],
		scanSummary: null,
		...INSPECTION_STORY_TOPIC_FIELDS,
		inspectionRepository: { ...INSPECTION_STORY_TOPIC_FIELDS.inspectionRepository, readMode: "full" },
	})
	const html = await renderWithRouter(
		<QueryClientProvider client={new QueryClient()}>
			<TopicInfo topic={topic} />
		</QueryClientProvider>,
	)
	expect(html).toContain("roastery-labs/bean-market")
	expect(html).not.toContain("Cost this month")
	expect(html).not.toContain("Visibility")
	expect(html).not.toContain("Full read")
})

for (const canReadFixPrompts of [true, false]) {
	test(`feedback precedes issue actions with prompt access ${canReadFixPrompts}`, async () => {
		const finding = toStoryFindingsState().findings[0]
		if (!finding) {
			throw new Error("Missing inspection finding fixture")
		}
		const html = await renderWithRouter(
			<InspectionFindingInfo
				finding={finding}
				isUpdating={false}
				canRate
				canReadFixPrompts={canReadFixPrompts}
				canUpdateInspectionFindings
				onUpdate={() => undefined}
				onRate={() => undefined}
				elements={INSPECTION_FINDING_INFO_ELEMENTS}
				renderFixPrompt={(_, actions) => (
					<FixPromptPanel
						{...FIX_PROMPT_STORY_SUBJECT}
						initialState={FIX_PROMPT_STORY_STATES.ready}
						findingActions={actions}
						copyToClipboard={async () => true}
						elements={FIX_PROMPT_DIALOG_ELEMENTS}
					/>
				)}
			/>,
		)
		const feedback = html.indexOf("Tell Carl why")
		expect(feedback).toBeGreaterThan(0)
		expect(html.indexOf("Dismiss")).toBeGreaterThan(feedback)
		expect(html.indexOf("Mark fixed")).toBeGreaterThan(feedback)
		if (canReadFixPrompts) {
			expect(html.indexOf("</table>")).toBeGreaterThan(0)
			expect(html.indexOf("</table>")).toBeLessThan(feedback)
		}
	})
}

test("a package change says declared if no lockfile confirms its version and calls a package page evidence", async () => {
	// one Maven release on GitHub with notes
	const packageChange = {
		ecosystem: "maven" as const,
		packageName: "com.example.orders:order-kit",
		installedPackageVersion: "2.19.0",
		targetPackageVersion: "2.23.1",
		latestStablePackageVersion: "2.23.1",
		packageVersionPublishedAt: "2026-12-13",
		declaringWorkspacePaths: ["services/worker"],
		packageCallSites: [],
		packageChangeKinds: ["New features" as const],
		packageChangeReason: "The worker can stream an order file.",
		packageChangeSummary: "Stream a large order file with readTree()",
		packageEvidenceUrl: "https://github.com/example/order-kit/releases/tag/2.23.1",
		packageChangeImpactScore: 1,
		isPackageMigrationPlanRequired: false,
	}
	const renderPackageChange = (
		packageChangeFields: Partial<typeof packageChange> & { isDeclaredPackageVersion?: boolean },
	) =>
		renderWithRouter(
			<InspectionPackageChangeInfo
				packageChange={{ ...packageChange, ...packageChangeFields }}
				elements={INSPECTION_FINDING_INFO_ELEMENTS}
			/>,
		)

	// a version that a lockfile or Maven itself settles is installed
	const installedHtml = await renderPackageChange({})
	expect(installedHtml).toContain("Installed 2.19.0")
	expect(installedHtml).toContain("Release notes for 2.23.1")

	// a Gradle project with no lockfile, and a release that only Maven Central describes
	const declaredHtml = await renderPackageChange({
		isDeclaredPackageVersion: true,
		packageEvidenceUrl: "https://central.sonatype.com/artifact/com.example.orders/order-kit/2.23.1",
	})
	expect(declaredHtml).toContain("Declared 2.19.0")
	expect(declaredHtml).not.toContain("Installed")
	expect(declaredHtml).toContain("Evidence")
	expect(declaredHtml).not.toContain("Release notes")
})

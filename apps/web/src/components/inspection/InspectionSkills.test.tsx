import { expect, mock, test } from "bun:test"
import { inspectionModels, type ReleasedInspectionModel } from "@carlnotes/contracts/enums"
import {
	InspectionReportCardDialog,
	type InspectionReportCardElements,
} from "@carlnotes/core/components/InspectionReportCard"
import { InspectionWorkspacesSection } from "@carlnotes/core/components/InspectionWorkspacesSection"
import {
	type InspectionWorkspaceRequests,
	useInspectionWorkspaces,
} from "@carlnotes/core/hooks/useInspectionWorkspaces"
import {
	INSPECTION_REPORT_CARD_STORY_READS,
	INSPECTION_REPORT_CARD_STORY_TOPIC,
} from "@carlnotes/core/lib/inspectionReportCardStories"
import { INSPECTION_WORKSPACE_STORY_REQUESTS } from "@carlnotes/core/lib/inspectionTopicPageStories"
import { configureVisitActions } from "@carlnotes/core/lib/visitActions"
import { act } from "react"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"
import { captureVisitEvent } from "@/lib/visitAnalytics"

const skill = {
	registry: "npm",
	packageName: `@example/${"long".repeat(20)}`,
	skillName: "client",
	skillTopicId: "topic",
	installedPackageVersion: "5.0.6",
	commit: "a".repeat(40),
}
const href = "https://carlnotes.com/topics/topic"
const elements: InspectionReportCardElements = {
	Frame: ({ children }) => <div>{children}</div>,
	Row: ({ name }) => <div>{name}</div>,
	Link: () => null,
	FixAll: () => null,
	InspectionCoverageLine: ({ coverageLabel, coverageReason }) => (
		<div>
			{coverageLabel} {coverageReason}
		</div>
	),
	SkillLink: ({ href, children, onOpen }) => (
		<a
			href={href}
			onClick={(event) => {
				event.preventDefault()
				onOpen()
			}}
		>
			{children}
		</a>
	),
}
test("show the linked and unavailable Skills with the same shared report and record only the kind on open", async () => {
	const record = mock((_name: string, _properties?: object) => {})
	const close = mock(() => {})
	const topic = INSPECTION_REPORT_CARD_STORY_TOPIC
	const reportCard = {
		...INSPECTION_REPORT_CARD_STORY_READS.visitor.reportCard,
		skillsUsed: [
			{ ...skill, skillTopicUrl: href },
			{ ...skill, skillTopicId: "gone", skillName: "Unavailable" },
		],
		unknownPackageVersions: 3,
		incompleteSkillReview: true,
	}
	configureVisitActions(record)
	try {
		const view = await renderTestHook(
			() => reportCard,
			(card) => (
				<InspectionReportCardDialog
					reportCard={card}
					canFixAll={false}
					onOpenSubject={() => {}}
					onClose={close}
					topic={topic}
					elements={elements}
				/>
			),
		)
		try {
			const links = view.container.querySelectorAll("a")
			expect(links.length).toBe(1)
			expect(links[0]?.getAttribute("href")).toBe(href)
			expect(links[0]?.textContent).toBe(`client · ${skill.packageName} 5.0.6`)
			expect(view.container.textContent).toContain("Unavailable")
			expect(view.container.textContent).toContain("Unknown installed versions · 3")
			expect(view.container.textContent).toContain("Some entries could not be checked")
			record.mockClear()
			await act(async () => links[0]?.click())
			expect(record.mock.calls).toEqual([["visit_inspection_skill_opened", { kind: "performance" }]])
			expect(close).toHaveBeenCalledTimes(1)
		} finally {
			await view.close()
		}
	} finally {
		configureVisitActions(captureVisitEvent)
	}
})

test("render one range and a separate Budget line in the shared workspace control", async () => {
	const view = await renderTestHook(
		() => 36111,
		(estimateCents) => (
			<InspectionWorkspacesSection
				workspaces={{
					estimateCents,
					estimateLowCents: 26583,
					estimateHighCents: 46650,
					overBudgetCents: 1100,
					modules: [{ path: ".", inspectableBytes: 300 }],
					modulePaths: [],
					pickTotal: null,
					isPending: false,
					errorLine: null,
					togglePath: () => {},
				}}
				isDisabled={false}
				elements={{
					Row: ({ start }) => <div>{start}</div>,
					Estimate: ({ label, priceText }) => (
						<div data-estimate="">
							{label} {priceText}
						</div>
					),
					Line: ({ text }) => <p>{text}</p>,
					AiModelSelect: () => null,
					ModuleTable: () => null,
					ModuleRow: () => null,
				}}
			/>
		),
	)
	try {
		expect(view.container.querySelector("[data-estimate]")?.textContent).toBe("Estimate: between $266 and $467")
		expect(view.container.querySelector("p")?.textContent).toContain("11")
		expect(view.container.textContent).not.toContain("361")
	} finally {
		await view.close()
	}
})

test("the shared editor reprices, saves and reloads each model without rewriting workspaces", async () => {
	// Store only the model actually submitted by the owner.
	let saved: ReleasedInspectionModel = "anthropicPremium"
	const requests: InspectionWorkspaceRequests = {
		...INSPECTION_WORKSPACE_STORY_REQUESTS,
		readModules: async () => ({
			modules: [],
			modulePaths: null,
			inspectableBytes: 27_243_155,
			inspectableFileCount: 4697,
			canEditInspectionModel: true,
			canUseSharedReads: true,
			inspectionModel: saved,
		}),
		save: async (topicId, paths, model) => {
			expect(topicId).toBe("topic-1")
			expect(paths).toBeUndefined()
			if (!model) {
				throw Error("missing selected model")
			}
			saved = model
			return { modulePaths: null, inspectableBytes: 27_243_155, pauseReason: null }
		},
	}

	// Mount the hook from scratch after every save.
	const usePicker = () =>
		useInspectionWorkspaces({ topicId: "topic-1", inspectionKind: "performance", isEnabled: true, requests })
	const prices = { anthropicStandard: 51508, anthropicPremium: 137050, openaiPremium: 293554, openaiStandard: 73600 }
	for (const choice of inspectionModels) {
		const view = await renderTestHook(usePicker)
		try {
			await waitForHook(() => !!view.read().modelChoice)
			await act(async () => view.read().modelChoice?.onChange(choice))
			expect(view.read().estimateCents).toBe(prices[choice])
			await act(async () => {
				expect(await view.read().savePick()).toBe(true)
			})
		} finally {
			await view.close()
		}

		// Verify the fresh form, including both ends of the range.
		const reload = await renderTestHook(usePicker)
		try {
			await waitForHook(() => !!reload.read().modelChoice)
			expect(reload.read().modelChoice?.field.value).toBe(choice)
			expect(reload.read().estimateCents).toBe(prices[choice])
			expect(reload.read().estimateLowCents).toBeLessThan(prices[choice])
			expect(reload.read().estimateHighCents).toBeGreaterThan(prices[choice])
		} finally {
			await reload.close()
		}
	}
})

test("a late draft estimate cannot replace the price of the current selection", async () => {
	const pending = Promise.withResolvers<{ estimateCents: number }>()
	const view = await renderTestHook(() =>
		useInspectionWorkspaces({
			topicId: "topic-1",
			inspectionKind: "performance",
			isEnabled: true,
			requests: {
				...INSPECTION_WORKSPACE_STORY_REQUESTS,
				estimate: async (_, selection) =>
					selection.inspectionModel === "anthropicPremium" ? pending.promise : { estimateCents: 8821 },
			},
		}),
	)
	try {
		await waitForHook(() => !!view.read().modelChoice)
		await act(async () => view.read().modelChoice?.onChange("anthropicStandard"))
		await waitForHook(() => view.read().estimateCents === 8821)
		await act(async () => pending.resolve({ estimateCents: 11000 }))
		expect(view.read().estimateCents).toBe(8821)
	} finally {
		await view.close()
	}
})

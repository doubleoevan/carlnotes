// tests of the Inspect button's window in both apps: the estimates of another AI model, an earlier estimate that comes
// late, a failed and a refused estimate, and who may choose the model and a full inspection
import { afterAll, beforeEach, expect, mock, test } from "bun:test"
import type { ReleasedInspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionReadPreviewResponse, InspectionStartRefusalResponse } from "@carlnotes/contracts/inspections"
import {
	InspectionStartButton,
	type InspectionStartButtonElements,
	type InspectionStartRequests,
} from "@carlnotes/core/components/InspectionStartButton"
import { INSPECTION_STORY_REPOSITORY } from "@carlnotes/core/lib/inspectionTopicPageStories"
import { configureVisitActions } from "@carlnotes/core/lib/visitActions"
import { act } from "react"
import { type HookTestHarness, renderTestHook } from "@/lib/hookTestHarness"
import { captureVisitEvent } from "@/lib/visitAnalytics"

// plain elements, so the tests read the window's own state
const testElements: InspectionStartButtonElements = {
	Repository: { Text: ({ text }) => <span>{text}</span>, Link: ({ label }) => <code>{label}</code> },
	Trigger: ({ label, onPress }) => (
		<button type="button" data-open onClick={onPress}>
			{label}
		</button>
	),
	Running: ({ label }) => <p data-running>{label}</p>,
	AiModelSelect: ({ value, options, onChange }) => (
		<div data-model={value}>
			{options.map((option) => (
				<button type="button" key={option.value} data-option={option.value} onClick={() => onChange(option.value)}>
					{option.label}
				</button>
			))}
		</div>
	),
	Choice: ({ label, cost, isSelected, onSelect }) => (
		<button type="button" data-choice={label} data-selected={isSelected} disabled={!onSelect} onClick={onSelect}>
			{cost}
		</button>
	),
	Dialog: ({ description, payerNote, modelSelect, children, onClose, onConfirm }) => (
		<div data-window>
			<p data-description>{description}</p>
			{children}
			<p data-payer>{payerNote}</p>
			{modelSelect}
			<button type="button" data-close onClick={onClose}>
				Cancel
			</button>
			<button type="button" data-confirm disabled={!onConfirm} onClick={onConfirm}>
				Inspect
			</button>
		</div>
	),
}

// each estimate that the window asked for, which a test resolves or rejects by hand
type AskedEstimate = {
	inspectionModel?: ReleasedInspectionModel
	signal?: AbortSignal
	resolveEstimate: (response: InspectionReadPreviewResponse | InspectionStartRefusalResponse) => Promise<void>
	rejectEstimate: () => Promise<void>
}
let askedEstimates: AskedEstimate[] = []
const sendInspectionStart = mock<InspectionStartRequests["sendInspectionStart"]>(async () => ({
	inspectionId: "inspection-1",
	isAlreadyUnderWay: false,
}))
const requests: InspectionStartRequests = {
	sendInspectionStart,
	sendInspectionStop: async () => ({ status: "stopped" }),
	sendInspectionReadPreview: (_topicId, { inspectionModel, signal } = {}) => {
		const response = Promise.withResolvers<InspectionReadPreviewResponse | InspectionStartRefusalResponse>()
		askedEstimates.push({
			inspectionModel,
			signal,
			resolveEstimate: (estimates) => act(async () => response.resolve(estimates)),
			rejectEstimate: () => act(async () => response.reject(new Error("no estimate"))),
		})
		return response.promise
	},
}

// the visit events that the window sends
const recordVisitEvent = mock((_name: string, _properties?: object) => {})
beforeEach(() => {
	askedEstimates = []
	sendInspectionStart.mockClear()
	recordVisitEvent.mockClear()
	configureVisitActions(recordVisitEvent)
})
afterAll(() => configureVisitActions(captureVisitEvent))

// an estimate of both inspections, or of the incremental one alone
function toEstimates({
	estimateCents,
	inspectionModel,
	payer = "platform",
	hasFullInspection = true,
}: {
	estimateCents: number
	inspectionModel?: ReleasedInspectionModel
	payer?: "platform" | "customer"
	hasFullInspection?: boolean
}): InspectionReadPreviewResponse {
	const sharedEstimateFields = {
		baseCommitSha: "1".repeat(40),
		commitSha: "2".repeat(40),
		payer,
		changedBytes: 50,
		totalBytes: 1000,
		platformHoldCents: 0,
		customerHoldCents: 0,
		inspectionModel,
	}
	return {
		...sharedEstimateFields,
		mode: "incremental",
		ownerFull: false,
		reasons: [],
		estimateCents,
		confirmation: `incremental-${estimateCents}`,
		fullInspection: hasFullInspection
			? {
					...sharedEstimateFields,
					mode: "full",
					ownerFull: true,
					reasons: ["owner"],
					estimateCents: estimateCents * 10,
					confirmation: `full-${estimateCents}`,
				}
			: undefined,
	}
}

// the button of a Topic, with what a test reads in its window and presses there
async function openInspectWindow(inspectionKind: "performance" | "security" = "performance"): Promise<{
	buttonHarness: HookTestHarness<null>
	pressElement: (selector: string) => Promise<void>
	readElementText: (selector: string) => string | null | undefined
}> {
	const topic = {
		id: "topic-1",
		canStartInspection: true,
		inspectionKind,
		inspectionRepository: INSPECTION_STORY_REPOSITORY,
	}
	const buttonHarness = await renderTestHook(
		() => null,
		() => (
			<InspectionStartButton
				topic={topic}
				requests={requests}
				onReloadTopicPage={() => {}}
				onWarning={() => {}}
				elements={testElements}
			/>
		),
	)
	const pressElement = (selector: string): Promise<void> =>
		act(async () => buttonHarness.container.querySelector<HTMLElement>(selector)?.click())
	await pressElement("[data-open]")
	return {
		buttonHarness,
		pressElement,
		readElementText: (selector) => buttonHarness.container.querySelector(selector)?.textContent,
	}
}

test("another AI model loads new prices, keeps the chosen inspection, and is the one that Inspect starts", async () => {
	// the first estimates ask for no model, so they show the saved one
	const { buttonHarness, pressElement, readElementText } = await openInspectWindow()
	try {
		expect(readElementText("[data-description]")).toBe("Estimating inspection costs…")
		expect(askedEstimates.map(({ inspectionModel }) => inspectionModel)).toEqual([undefined])
		await askedEstimates[0]?.resolveEstimate(
			toEstimates({ estimateCents: 4_000, inspectionModel: "anthropicStandard" }),
		)
		expect(buttonHarness.container.querySelector("[data-model=anthropicStandard]")).not.toBeNull()
		expect(readElementText("[data-payer]")).toBe("Your coffee fund pays for this inspection.")

		// choose the full inspection, then another model. its old price can't be confirmed
		await pressElement("[data-choice='Full inspection']")
		await pressElement("[data-option=openaiStandard]")
		expect(askedEstimates.map(({ inspectionModel }) => inspectionModel)).toEqual([undefined, "openaiStandard"])
		expect(readElementText("[data-description]")).toBe("Estimating inspection costs…")
		expect(readElementText("[data-choice='Full inspection']")).toBe("Estimate: …")
		expect(buttonHarness.container.querySelector("[data-confirm]")?.hasAttribute("disabled")).toBe(true)

		// the new prices, with the full inspection still chosen
		await askedEstimates[1]?.resolveEstimate(toEstimates({ estimateCents: 6_000, inspectionModel: "openaiStandard" }))
		expect(readElementText("[data-choice='Incremental inspection']")).toBe("Estimate: $60")
		expect(readElementText("[data-choice='Full inspection'][data-selected=true]")).toBe("Estimate: $600")
		expect(recordVisitEvent.mock.calls.map(([eventName]) => eventName)).toEqual([
			"visit_inspection_estimate_shown",
			"visit_inspection_estimate_shown",
		])

		// Inspect sends the confirmed estimate of the chosen model
		await pressElement("[data-confirm]")
		expect(sendInspectionStart.mock.calls).toEqual([
			["topic-1", expect.objectContaining({ confirmation: "full-6000", inspectionModel: "openaiStandard" })],
		])
		expect(readElementText("[data-running]")).toBe("Carl is inspecting…")
	} finally {
		await buttonHarness.close()
	}
})

test("an earlier model's late estimate never replaces the chosen one, and a closed window ends its request", async () => {
	// choose two models in a row before either estimate arrives
	const { buttonHarness, pressElement, readElementText } = await openInspectWindow()
	try {
		await askedEstimates[0]?.resolveEstimate(
			toEstimates({ estimateCents: 4_000, inspectionModel: "anthropicStandard" }),
		)
		await pressElement("[data-option=openaiPremium]")
		await pressElement("[data-option=openaiStandard]")
		expect(askedEstimates.map(({ signal }) => signal?.aborted)).toEqual([true, true, false])

		// the later choice's prices stay when the earlier ones arrive
		await askedEstimates[2]?.resolveEstimate(toEstimates({ estimateCents: 6_000, inspectionModel: "openaiStandard" }))
		await askedEstimates[1]?.resolveEstimate(toEstimates({ estimateCents: 9_000, inspectionModel: "openaiPremium" }))
		expect(readElementText("[data-choice='Incremental inspection']")).toBe("Estimate: $60")
		expect(buttonHarness.container.querySelector("[data-model=openaiStandard]")).not.toBeNull()

		// a closed window opens again on the saved model
		await pressElement("[data-option=anthropicPremium]")
		await pressElement("[data-close]")
		expect(askedEstimates[3]?.signal?.aborted).toBe(true)
		await askedEstimates[3]?.resolveEstimate(toEstimates({ estimateCents: 8_000, inspectionModel: "anthropicPremium" }))
		expect(buttonHarness.container.querySelector("[data-window]")).toBeNull()
		await pressElement("[data-open]")
		expect(askedEstimates[4]?.inspectionModel).toBeUndefined()
		expect(buttonHarness.container.querySelector("[data-model]")).toBeNull()
	} finally {
		await buttonHarness.close()
	}
})

test("a failed estimate leaves the model to choose again and nothing to start", async () => {
	// the estimate of another model fails
	const { buttonHarness, pressElement, readElementText } = await openInspectWindow()
	try {
		await askedEstimates[0]?.resolveEstimate(
			toEstimates({ estimateCents: 4_000, inspectionModel: "anthropicStandard" }),
		)
		await pressElement("[data-option=openaiStandard]")
		await askedEstimates[1]?.rejectEstimate()
		expect(readElementText("[data-description]")).toContain("Couldn’t estimate this inspection.")
		expect(buttonHarness.container.querySelector("[data-choice]")).toBeNull()
		expect(buttonHarness.container.querySelector("[data-confirm]")?.hasAttribute("disabled")).toBe(true)

		// the saved model loads its prices again
		await pressElement("[data-option=anthropicStandard]")
		await askedEstimates[2]?.resolveEstimate(
			toEstimates({ estimateCents: 4_000, inspectionModel: "anthropicStandard" }),
		)
		expect(readElementText("[data-choice='Incremental inspection']")).toBe("Estimate: $40")
		expect(buttonHarness.container.querySelector("[data-confirm]")?.hasAttribute("disabled")).toBe(false)
	} finally {
		await buttonHarness.close()
	}
})

test("a person whose plan has no inspections reads why and can start none", async () => {
	const { buttonHarness, readElementText } = await openInspectWindow()
	try {
		await askedEstimates[0]?.resolveEstimate({ refusal: "planWithoutInspections" })
		expect(readElementText("[data-description]")).toBe("Upgrade to Enterprise to start an inspection.")
		expect(buttonHarness.container.querySelector("[data-choice]")).toBeNull()
		expect(buttonHarness.container.querySelector("[data-confirm]")?.hasAttribute("disabled")).toBe(true)
		expect(recordVisitEvent).not.toHaveBeenCalled()
	} finally {
		await buttonHarness.close()
	}
})

test("the owner's own key offers a teammate neither a model nor a full inspection", async () => {
	const { buttonHarness, readElementText } = await openInspectWindow()
	try {
		await askedEstimates[0]?.resolveEstimate(
			toEstimates({ estimateCents: 4_000, payer: "customer", hasFullInspection: false }),
		)
		expect(buttonHarness.container.querySelector("[data-model]")).toBeNull()
		expect(buttonHarness.container.querySelector("[data-choice='Full inspection']")?.hasAttribute("disabled")).toBe(
			true,
		)
		expect(readElementText("[data-payer]")).toContain("The owner’s model key covers the inspection.")
		expect(buttonHarness.container.querySelector("[data-confirm]")?.hasAttribute("disabled")).toBe(false)
	} finally {
		await buttonHarness.close()
	}
})

test("the dropdown goes once the owner's own key pays, even after another model was chosen", async () => {
	const { buttonHarness, pressElement } = await openInspectWindow()
	try {
		// choose another model at our prices
		await askedEstimates[0]?.resolveEstimate(
			toEstimates({ estimateCents: 4_000, inspectionModel: "anthropicStandard" }),
		)
		await pressElement("[data-option='openaiStandard']")
		expect(buttonHarness.container.querySelector("[data-model='openaiStandard']")).not.toBeNull()

		// the owner turned on an own key meanwhile, so the new estimate names no model
		await askedEstimates[1]?.resolveEstimate(toEstimates({ estimateCents: 4_000, payer: "customer" }))
		expect(buttonHarness.container.querySelector("[data-model]")).toBeNull()
	} finally {
		await buttonHarness.close()
	}
})

test("a Security inspection offers Claude Opus 5.6 alone", async () => {
	const { buttonHarness } = await openInspectWindow("security")
	try {
		await askedEstimates[0]?.resolveEstimate(
			toEstimates({ estimateCents: 4_000, inspectionModel: "anthropicStandard" }),
		)
		const modelNames = [...buttonHarness.container.querySelectorAll("[data-option]")].map(
			(modelOption) => modelOption.textContent,
		)
		expect(modelNames).toEqual(["Claude Opus 5.6"])
	} finally {
		await buttonHarness.close()
	}
})

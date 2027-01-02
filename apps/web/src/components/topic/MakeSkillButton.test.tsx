// tests for the Make a Skill button that web and mobile share: the confirm dialog, what a confirmed press opens, what a
// refusal shows, and what happens if the popup closes before the Skill is made
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as apiClient from "@carlnotes/client/apiClient"
import * as topicClient from "@carlnotes/client/topicClient"
import type { MakeSkillResponse } from "@carlnotes/contracts/topicPayloads"
import { MakeSkillButton, type MakeSkillButtonElements } from "@carlnotes/core/components/MakeSkillButton"
import { STORY_SKILL_WITHOUT_TEAM } from "@carlnotes/core/lib/releasesTopicStories"
import { configureVisitActions } from "@carlnotes/core/lib/visitActions"
import { act, type ComponentProps } from "react"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"

// the props that the button, the confirm dialog and the form were last drawn with
let actionButtonProps: ComponentProps<MakeSkillButtonElements["ActionButton"]> | null
let confirmDialogProps: ComponentProps<MakeSkillButtonElements["Confirm"]> | null
let skillFormProps: ComponentProps<MakeSkillButtonElements["SkillForm"]> | null
const RECORDING_ELEMENTS: MakeSkillButtonElements = {
	ActionButton: (props) => {
		actionButtonProps = props
		return null
	},
	Confirm: (props) => {
		confirmDialogProps = props
		return null
	},
	SkillForm: (props) => {
		skillFormProps = props
		return null
	},
}

// each test closes its mounted React environment and puts the spies back
const cleanups: (() => Promise<void>)[] = []
const visitActions: unknown[] = []
beforeEach(() => {
	actionButtonProps = null
	confirmDialogProps = null
	skillFormProps = null
	visitActions.length = 0
	configureVisitActions((actionName, actionProperties) => void visitActions.push([actionName, actionProperties]))
	spyOn(console, "error").mockImplementation(() => {})
})
afterEach(async () => {
	for (const closeHarness of cleanups.splice(0)) {
		await closeHarness()
	}
	configureVisitActions(() => {})
	mock.restore()
})

type MountedMakeSkillButton = {
	closePopup: () => Promise<void>
	openedTopicIds: string[]
	isTopicPageOutdated: () => boolean | undefined
}

// mount the button of one Finding in a popup that can close, and record the Skills that the button opens
async function mountMakeSkillButton(): Promise<MountedMakeSkillButton> {
	let isPopupOpen = true
	const openedTopicIds: string[] = []
	const harness = await renderTestHook(
		() => undefined,
		() =>
			isPopupOpen && (
				<MakeSkillButton
					findingId="finding-1"
					findingTitle="eslint 10.0.0"
					onOpenSkill={(topicId) => void openedTopicIds.push(topicId)}
					elements={RECORDING_ELEMENTS}
				/>
			),
	)
	cleanups.push(harness.close)
	const closePopup = async (): Promise<void> => {
		isPopupOpen = false
		await harness.render()
	}

	// cache a page that holds the Finding. the page is out of date once the package has a Skill
	const topicPageQueryKey = ["topic-page", "admin-1", "releases"]
	harness.client.setQueryData(topicPageQueryKey, { status: "found" })
	const isTopicPageOutdated = (): boolean | undefined => harness.client.getQueryState(topicPageQueryKey)?.isInvalidated
	return { closePopup, openedTopicIds, isTopicPageOutdated }
}

// press the button, then confirm
async function confirmMakeSkill(): Promise<void> {
	await act(async () => actionButtonProps?.onPress())
	await act(async () => confirmDialogProps?.onConfirm())
}

test("a press opens the confirm dialog, and a canceled press makes no Skill", async () => {
	const sendMakeSkillSpy = spyOn(topicClient, "sendMakeSkill").mockRejectedValue(new Error("not sent in this test"))
	await mountMakeSkillButton()
	expect(confirmDialogProps).toBeNull()
	await act(async () => actionButtonProps?.onPress())
	expect(confirmDialogProps).toMatchObject({ title: "Make a Skill from eslint 10.0.0?", confirmLabel: "Make a Skill" })

	// the button stays as it was, and nothing is sent or counted
	await act(async () => confirmDialogProps?.onClose())
	expect(actionButtonProps).toMatchObject({ label: "Make a Skill", isDisabled: false })
	expect([sendMakeSkillSpy.mock.calls, visitActions]).toEqual([[], []])
})

test("a confirmed press makes the Skill and opens it, with no form in between", async () => {
	const makeSkillResponse = Promise.withResolvers<MakeSkillResponse>()
	const sendMakeSkillSpy = spyOn(topicClient, "sendMakeSkill").mockReturnValue(makeSkillResponse.promise)
	const { openedTopicIds, isTopicPageOutdated } = await mountMakeSkillButton()
	expect(actionButtonProps).toMatchObject({ label: "Make a Skill", icon: "cpuAi", isDisabled: false })

	// the button says that the Skill is being made, and takes no second press
	await confirmMakeSkill()
	await waitForHook(() => actionButtonProps?.isDisabled === true)
	expect(actionButtonProps?.label).toBe("Making a Skill…")
	expect(sendMakeSkillSpy.mock.calls).toEqual([
		["finding-1", { scheduledTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }],
	])
	expect(visitActions).toEqual([["visit_skill_action", { action: "make" }]])

	// the Skill opens, and the pages with the Finding are read again
	await act(async () => makeSkillResponse.resolve({ id: "skill-1" }))
	await waitForHook(() => openedTopicIds.length > 0)
	expect(openedTopicIds).toEqual(["skill-1"])
	expect([skillFormProps, isTopicPageOutdated()]).toEqual([null, true])
})

test("a missing value opens the form with the rest filled in, and the saved form opens the Skill", async () => {
	spyOn(topicClient, "sendMakeSkill").mockResolvedValue(STORY_SKILL_WITHOUT_TEAM)
	const { openedTopicIds, isTopicPageOutdated } = await mountMakeSkillButton()
	await confirmMakeSkill()
	await waitForHook(() => skillFormProps !== null)
	expect(skillFormProps?.incompleteSkill).toEqual(STORY_SKILL_WITHOUT_TEAM)
	expect(actionButtonProps).toMatchObject({ label: "Make a Skill", isDisabled: false })
	expect([openedTopicIds, isTopicPageOutdated()]).toEqual([[], false])

	// the save made the Skill
	await act(async () => skillFormProps?.onSkillSaved("skill-2"))
	expect([openedTopicIds, isTopicPageOutdated()]).toEqual([["skill-2"], true])
})

test("a refused press says why and can be repeated", async () => {
	const showErrorSpy = spyOn(apiClient, "showClientError").mockImplementation(() => {})
	spyOn(topicClient, "sendMakeSkill").mockRejectedValue(new Error("Too many new Topics. Try again later."))
	const { openedTopicIds } = await mountMakeSkillButton()
	await confirmMakeSkill()
	await waitForHook(() => showErrorSpy.mock.calls.length > 0 && actionButtonProps?.isDisabled === false)
	expect(showErrorSpy.mock.calls).toEqual([["Too many new Topics. Try again later."]])
	expect(actionButtonProps).toMatchObject({ label: "Make a Skill", isDisabled: false })
	expect([openedTopicIds, skillFormProps]).toEqual([[], null])
})

test("a popup that closed before the Skill was made opens nothing, and the pages with its Finding are read again", async () => {
	const makeSkillResponse = Promise.withResolvers<MakeSkillResponse>()
	spyOn(topicClient, "sendMakeSkill").mockReturnValue(makeSkillResponse.promise)
	const { closePopup, openedTopicIds, isTopicPageOutdated } = await mountMakeSkillButton()
	await confirmMakeSkill()

	// the user closes the popup before the Skill is made
	await closePopup()
	await act(async () => makeSkillResponse.resolve({ id: "skill-1" }))
	await waitForHook(() => isTopicPageOutdated() === true)
	expect(openedTopicIds).toEqual([])
})

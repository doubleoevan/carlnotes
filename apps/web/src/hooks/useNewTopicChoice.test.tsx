// tests for the New Topic choice that web and mobile share: who gets Releases, what a press on Releases does, and when
// Releases is missing
import { afterEach, beforeEach, expect, type Mock, mock, spyOn, test } from "bun:test"
import * as apiClient from "@carlnotes/client/apiClient"
import * as authClientModule from "@carlnotes/client/authClient"
import * as topicClient from "@carlnotes/client/topicClient"
import { useNewTopicChoice } from "@carlnotes/core/hooks/useNewTopicChoice"
import { act } from "react"
import { type HookTestHarness, renderTestHook, waitForHook } from "@/lib/hookTestHarness"

// each test closes its mounted React environment and puts the spies back
const cleanups: (() => Promise<void>)[] = []
beforeEach(() => {
	spyOn(console, "error").mockImplementation(() => {})
})
afterEach(async () => {
	for (const closeHarness of cleanups.splice(0)) {
		await closeHarness()
	}
	mock.restore()
})

type MountedNewTopicChoice = {
	harness: HookTestHarness<ReturnType<typeof useNewTopicChoice>>
	openedTopicIds: string[]
	onClose: Mock<() => void>
}

// mount the choice for a user with the role, and record which Topics open and whether the dialog closes
async function mountNewTopicChoice(userRole: string): Promise<MountedNewTopicChoice> {
	spyOn(authClientModule, "authClient").mockReturnValue({
		useSession: () => ({ data: { user: { id: "user-1", role: userRole } }, isPending: false }),
	} as never)
	const openedTopicIds: string[] = []
	const onClose = mock(() => {})
	const harness = await renderTestHook(() =>
		useNewTopicChoice({
			initialTeam: { teamId: "team-1", name: "Go Skills" },
			onTopicSaved: (topicId) => void openedTopicIds.push(topicId),
			onClose,
		}),
	)
	cleanups.push(harness.close)
	return { harness, openedTopicIds, onClose }
}

test("one press on Releases creates the Releases Topic on the menu's Team and opens the Topic", async () => {
	spyOn(topicClient, "fetchReleasesTopicId").mockResolvedValue(null)
	const createReleasesTopicSpy = spyOn(topicClient, "sendCreateReleasesTopic").mockResolvedValue("topic-1")
	const { harness, openedTopicIds, onClose } = await mountNewTopicChoice("admin")
	await waitForHook(() => harness.read().onChooseReleasesTopic !== undefined)

	// the option is disabled while the Topic is being created, and no form opens in between
	await act(async () => harness.read().onChooseReleasesTopic?.())
	await waitForHook(() => harness.read().isCreatingReleasesTopic === true)
	expect(harness.read().chosenDialog).toBeNull()
	expect(createReleasesTopicSpy.mock.calls).toEqual([
		[{ scheduledTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, teamId: "team-1" }],
	])
	expect(openedTopicIds).toEqual(["topic-1"])
	expect(onClose).toHaveBeenCalledTimes(1)
})

test("a failed press says why and leaves the choice open", async () => {
	const showErrorSpy = spyOn(apiClient, "showClientError").mockImplementation(() => {})
	spyOn(topicClient, "fetchReleasesTopicId").mockResolvedValue(null)
	spyOn(topicClient, "sendCreateReleasesTopic").mockRejectedValue(new Error("Too many new Topics. Try again later."))
	const { harness, openedTopicIds, onClose } = await mountNewTopicChoice("admin")
	await waitForHook(() => harness.read().onChooseReleasesTopic !== undefined)
	await act(async () => harness.read().onChooseReleasesTopic?.())
	expect(showErrorSpy).toHaveBeenCalledWith("Too many new Topics. Try again later.")
	expect(harness.read().isCreatingReleasesTopic).toBe(false)
	expect([openedTopicIds, onClose.mock.calls]).toEqual([[], []])
})

test("a Releases Topic that is created late doesn't open once the user chose another form", async () => {
	spyOn(topicClient, "fetchReleasesTopicId").mockResolvedValue(null)
	const createReleasesTopicResponse = Promise.withResolvers<string>()
	spyOn(topicClient, "sendCreateReleasesTopic").mockReturnValue(createReleasesTopicResponse.promise)
	const { harness, openedTopicIds, onClose } = await mountNewTopicChoice("admin")
	await waitForHook(() => harness.read().onChooseReleasesTopic !== undefined)

	// the user opens the Skill form while the Releases Topic is being created
	await act(async () => harness.read().onChooseReleasesTopic?.())
	await waitForHook(() => harness.read().isCreatingReleasesTopic === true)
	await act(async () => harness.read().onChooseSkill?.())
	expect(harness.read()).toMatchObject({ chosenDialog: "skill", isCreatingReleasesTopic: false })
	await act(async () => createReleasesTopicResponse.resolve("topic-1"))
	expect(harness.read().chosenDialog).toBe("skill")
	expect([openedTopicIds, onClose.mock.calls]).toEqual([[], []])
})

test("a Topic that is ready after the dialog closed opens nothing", async () => {
	spyOn(topicClient, "fetchReleasesTopicId").mockResolvedValue(null)
	const createResponse = Promise.withResolvers<string>()
	spyOn(topicClient, "sendCreateReleasesTopic").mockReturnValue(createResponse.promise)
	const { harness, openedTopicIds, onClose } = await mountNewTopicChoice("admin")
	await waitForHook(() => harness.read().onChooseReleasesTopic !== undefined)
	await act(async () => harness.read().onChooseReleasesTopic?.())
	await waitForHook(() => harness.read().isCreatingReleasesTopic === true)

	// the response arrives once nothing shows the choice
	await harness.close()
	cleanups.length = 0
	createResponse.resolve("topic-1")
	await Bun.sleep(0)
	expect([openedTopicIds, onClose.mock.calls]).toEqual([[], []])
})

test("Releases is missing while there is a Releases Topic", async () => {
	const fetchReleasesTopicIdSpy = spyOn(topicClient, "fetchReleasesTopicId").mockResolvedValue("topic-1")
	const { harness } = await mountNewTopicChoice("admin")
	await waitForHook(() => !harness.client.isFetching() && fetchReleasesTopicIdSpy.mock.calls.length > 0)
	expect(harness.read().onChooseReleasesTopic).toBeUndefined()
	expect(harness.read().onChooseSkill).toBeDefined()
})

test("a user who is not an admin gets neither Skill nor Releases, and no request looks for a Releases Topic", async () => {
	const fetchReleasesTopicIdSpy = spyOn(topicClient, "fetchReleasesTopicId").mockResolvedValue(null)
	const { harness } = await mountNewTopicChoice("user")
	expect(harness.read()).toMatchObject({ onChooseReleasesTopic: undefined, onChooseSkill: undefined })
	expect(fetchReleasesTopicIdSpy).not.toHaveBeenCalled()
})

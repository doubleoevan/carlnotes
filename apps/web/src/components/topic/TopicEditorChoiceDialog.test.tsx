// test for the web's New Topic dialog: an admin's menu gets each choice of the hook that web and mobile share
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as authClientModule from "@carlnotes/client/authClient"
import * as topicClient from "@carlnotes/client/topicClient"
import * as topicEditorChoiceModule from "@carlnotes/core/components/TopicEditorChoice"
import { type HookTestHarness, renderTestHook, waitForHook } from "@/lib/hookTestHarness"
import { NewTopicDialog } from "./TopicEditorChoiceDialog"

// close the mounted React environment and put the spies back
let harness: HookTestHarness<void> | null = null
afterEach(async () => {
	await harness?.close()
	harness = null
	mock.restore()
})

test("an admin can choose Inspection, Skill and Releases while there is no Releases Topic", async () => {
	spyOn(authClientModule, "authClient").mockReturnValue({
		useSession: () => ({ data: { user: { id: "user-1", role: "admin" } }, isPending: false }),
	} as never)
	spyOn(topicClient, "fetchReleasesTopicId").mockResolvedValue(null)
	const topicEditorChoiceSpy = spyOn(topicEditorChoiceModule, "TopicEditorChoice").mockReturnValue(null as never)
	harness = await renderTestHook(
		() => {},
		() => <NewTopicDialog onClose={() => {}} onTopicSaved={async () => {}} />,
	)

	// the menu's choices, once the read of the Releases Topic has ended
	const readProps = () => topicEditorChoiceSpy.mock.lastCall?.[0]
	await waitForHook(() => readProps()?.onChooseReleasesTopic !== undefined)
	expect(readProps()).toMatchObject({
		isEditingTopic: false,
		isCreatingReleasesTopic: false,
		onChooseTopicForm: expect.any(Function),
		onChooseInspection: expect.any(Function),
		onChooseSkill: expect.any(Function),
	})
})

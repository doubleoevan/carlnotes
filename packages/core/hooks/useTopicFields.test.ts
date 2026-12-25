// the Topic save payload's tests: the schedule's Pause goes out only once the edit changed it

import { expect, test } from "bun:test"
import { type TopicFields, toUpdateTopicPayload } from "./useTopicFields"

// the fields of a public Topic with no Sources and the given pause, loaded and as edited
function toPauseFields(loadedIsSchedulePaused: boolean, isSchedulePaused: boolean): TopicFields<never> {
	return {
		defaultSourceKeys: [],
		addedSources: [],
		keptSources: [],
		promptSourceUrls: [],
		emailInvites: [],
		visibility: "public",
		isSchedulePaused,
		loadedIsSchedulePaused,
	} as unknown as TopicFields<never>
}

test("a save that left the Pause alone sends none, and one that turned it sends the new value", () => {
	// another editor's Pause survives a name-only edit
	expect(toUpdateTopicPayload(toPauseFields(false, false))).not.toHaveProperty("isSchedulePaused")
	expect(toUpdateTopicPayload(toPauseFields(true, true))).not.toHaveProperty("isSchedulePaused")

	// a Pause turned on or off goes out
	expect(toUpdateTopicPayload(toPauseFields(false, true))).toMatchObject({ isSchedulePaused: true })
	expect(toUpdateTopicPayload(toPauseFields(true, false))).toMatchObject({ isSchedulePaused: false })
})

// the Add Widget option in a topic's share menu: live for a public topic, disabled with the posting options' reason for
// an invite and a private topic, the owner's call to make the topic public, and absent from a Topic Post's share
import { expect, mock, test } from "bun:test"
import type { Visibility } from "@carlnotes/contracts/enums"
import type { InspectionShareRepository } from "@carlnotes/core/lib/newInspection"
import { act } from "react"
import { renderTestHook } from "@/lib/hookTestHarness"
import { TopicShareOptions } from "./TopicShareOptions"

// render the share options for a topic, and return the Add Widget option and the handlers it can call
async function renderShareOptions({
	visibility,
	isTopicOwner = false,
	isTopicPost = false,
	inspectionRepository,
}: {
	visibility: Visibility
	isTopicOwner?: boolean
	isTopicPost?: boolean
	inspectionRepository?: InspectionShareRepository
}) {
	const onAddTopicWidget = mock(() => {})
	const onMakeTopicPublic = mock(() => {})
	const view = await renderTestHook(
		() => null,
		() => (
			<TopicShareOptions
				topic={{ id: "topic-1", name: "Espresso", visibility, isTopicOwner, inspectionRepository }}
				topicPost={
					isTopicPost ? { id: "post-1", title: "A post", path: "/topics/topic-1/espresso/posts/post-1" } : undefined
				}
				onMakeTopicPublic={onMakeTopicPublic}
				onDismiss={() => {}}
				onReport={() => {}}
				onAddTopicWidget={onAddTopicWidget}
			/>
		),
	)
	const row = [...view.container.querySelectorAll("button")].find((button) => button.textContent === "Add Widget")
	return { view, row, onAddTopicWidget, onMakeTopicPublic }
}

test("the row is live for a public topic and opens the dialog", async () => {
	const { view, row, onAddTopicWidget } = await renderShareOptions({ visibility: "public" })
	try {
		expect(row?.getAttribute("aria-disabled")).toBeNull()
		await act(async () => row?.click())
		expect(onAddTopicWidget).toHaveBeenCalledTimes(1)
	} finally {
		await view.close()
	}
})

test("the row is disabled for an invite and a private topic, like the posting options", async () => {
	for (const visibility of ["invite", "private"] as const) {
		const { view, row, onAddTopicWidget } = await renderShareOptions({ visibility })
		try {
			// the row is disabled the way the x.com option is
			const xOption = [...view.container.querySelectorAll("button")].find((button) =>
				button.textContent?.includes("x.com"),
			)
			expect(row?.getAttribute("aria-disabled")).toBe("true")
			expect(row?.className).toBe(xOption?.className ?? "missing x.com option")
			await act(async () => row?.click())
			expect(onAddTopicWidget).not.toHaveBeenCalled()
		} finally {
			await view.close()
		}
	}
})

test("the owner's disabled row offers to make the topic public", async () => {
	const { view, row, onMakeTopicPublic } = await renderShareOptions({ visibility: "private", isTopicOwner: true })
	try {
		await act(async () => row?.click())
		expect(onMakeTopicPublic).toHaveBeenCalledTimes(1)
	} finally {
		await view.close()
	}
})

test("a Topic Post's share has no row", async () => {
	const { view, row } = await renderShareOptions({ visibility: "public", isTopicPost: true })
	try {
		expect(row).toBeUndefined()
	} finally {
		await view.close()
	}
})

test("Add Widget never offers to make a restricted inspection public", async () => {
	for (const inspectionRepository of [{ isVisibilityLocked: true }, { isPrivateRepository: true }]) {
		const { view, row, onMakeTopicPublic, onAddTopicWidget } = await renderShareOptions({
			visibility: "private",
			isTopicOwner: true,
			inspectionRepository,
		})
		try {
			await act(async () => row?.click())
			expect(row?.getAttribute("aria-disabled")).toBe("true")
			expect(onMakeTopicPublic).not.toHaveBeenCalled()
			expect(onAddTopicWidget).not.toHaveBeenCalled()
		} finally {
			await view.close()
		}
	}
})

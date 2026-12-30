import { afterEach, expect, spyOn, test } from "bun:test"
import { configureApiClient } from "@carlnotes/client/apiClient"
import type { ChatPage } from "@carlnotes/client/chatClient"
import type { ChatConversation, KeptChatAttachment } from "@carlnotes/contracts/chat"
import { toChatReplyLineText } from "@carlnotes/contracts/chatTurns"
import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { type TopicChat, useTopicChat } from "@carlnotes/core/hooks/useTopicChat"
import {
	activateChatAccount,
	clearProposedTopicEdit,
	publishTopicChanged,
	setChatId,
	startEditingTopic,
	toTopicEdit,
} from "@carlnotes/core/stores/chatConversationStore"
import * as spokenAnswers from "@carlnotes/core/stores/spokenAnswerStore"
import { act, useState } from "react"
import { type HookTestHarness, renderTestHook, waitForHook } from "@/lib/hookTestHarness"

// each hook test owns fetch, the account identity, and its mounted React environment
const originalFetch = globalThis.fetch
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
	// close the last mounted harness first. each harness restores the globals from before it
	for (const close of cleanups.splice(0).reverse()) {
		await close()
	}
	globalThis.fetch = originalFetch
	activateChatAccount(null)
	configureApiClient({ apiBaseUrl: "", showError: () => {} })
})

test("failed history stays closed until retry, and an exhausted creation quota permits existing Topic chat", async () => {
	// count history reads and chat posts
	let historyReadCount = 0
	// count submissions while keeping the reply open
	let chatPostCount = 0
	stubChatFetch(async (_url, init) => {
		if (init?.method === "POST") {
			chatPostCount += 1
			return toChatReplyResponse("Ready.")
		}
		historyReadCount += 1
		return historyReadCount === 1
			? new Response(null, { status: 500 })
			: Response.json(toChatConversation({ topicsRemaining: 0, topicLimit: 3 }))
	})
	// mount and exercise the conversation
	const topicChatHarness = await mountTopicChat()
	await waitForHook(() => topicChatHarness.read().hasLoadFailed)
	await act(async () => topicChatHarness.read().send("Should wait"))
	expect(chatPostCount).toBe(0)
	await act(async () => topicChatHarness.read().reload())
	await waitForHook(() => topicChatHarness.read().canChat)
	await act(async () => topicChatHarness.read().send("Existing Topic question"))
	expect(chatPostCount).toBe(1)
	expect(topicChatHarness.read().chatTurns[0]?.answer).toBe("Ready.")
})

test("account replacement rejects the old history and its restored proposal", async () => {
	// hold the old account response until the account changes
	const delayedHistoryResponse = Promise.withResolvers<Response>()
	// count history reads and chat posts
	let historyReadCount = 0
	stubChatFetch(async () => {
		historyReadCount += 1
		return historyReadCount === 1 ? delayedHistoryResponse.promise : Response.json(toChatConversation())
	})
	// mount and exercise the conversation
	const topicChatHarness = await mountTopicChat()
	await act(async () => {
		activateChatAccount("second-account")
		setChatId({ kind: "private", topicId: "topic-1" })
	})
	await waitForHook(() => topicChatHarness.read().isLoaded)
	await act(async () =>
		delayedHistoryResponse.resolve(
			Response.json(
				toChatConversation({
					chatTurns: [
						{
							question: "private old text",
							answer: "old",
							at: "2026-10-27T12:00:00Z",
							isSpoken: false,
							speaker: "host",
							podcastEpisodeChapter: null,
							answerLinkPreviews: [],
							attachments: [],
							linkPreviews: [],
							toolCalls: [{ toolName: "proposeTopicEdit", input: { tags: ["secret"] }, output: "" }],
						},
					],
				}),
			),
		),
	)
	// reject stale or cleared conversation contents
	expect(topicChatHarness.read().chatTurns).toEqual([])
	expect(toTopicEdit("topic-1")).toBeNull()
})

test("clear preserves history after rejection and removes it only after server acceptance", async () => {
	let isAccepted = false
	stubChatFetch(async (_url, init) =>
		init?.method === "DELETE"
			? new Response(null, { status: isAccepted ? 204 : 403 })
			: Response.json(
					toChatConversation({
						chatTurns: [
							{
								question: "keep",
								answer: "answer",
								at: "2026-10-27T12:00:00Z",
								isSpoken: false,
								speaker: "host",
								podcastEpisodeChapter: null,
								answerLinkPreviews: [],
								attachments: [],
								linkPreviews: [],
							},
						],
					}),
				),
	)
	// mount and exercise the conversation
	const topicChatHarness = await mountTopicChat()
	await waitForHook(() => topicChatHarness.read().isLoaded)
	await act(async () => {
		expect(await topicChatHarness.read().clear()).toBe(false)
	})
	expect(topicChatHarness.read().chatTurns).toHaveLength(1)
	isAccepted = true
	await act(async () => {
		expect(await topicChatHarness.read().clear()).toBe(true)
	})
	// reject stale or cleared conversation contents
	expect(topicChatHarness.read().chatTurns).toEqual([])
})

test("stopping a tool-only answer keeps its tool history and does not replay a POST", async () => {
	// count submissions while keeping the reply open
	let chatPostCount = 0
	stubChatFetch(async (_url, init) => {
		if (init?.method !== "POST") {
			return Response.json(toChatConversation())
		}
		chatPostCount += 1
		return new Response(
			new ReadableStream({
				start(controller) {
					controller.enqueue(
						new TextEncoder().encode(
							toChatReplyLineText({
								type: "toolCalls",
								toolCalls: {
									topicSaves: [],
									topicSaveRejections: [],
									chatToolCalls: [{ toolName: "readTopic", input: {}, output: "read" }],
								},
							}),
						),
					)
					init.signal?.addEventListener("abort", () => controller.error(new Error("native cancelled")), { once: true })
				},
			}),
		)
	})
	// mount and exercise the conversation
	const topicChatHarness = await mountTopicChat()
	await waitForHook(() => topicChatHarness.read().isLoaded)
	// interrupt the answer after its tool result arrives
	let sendChatPromise: Promise<void> | undefined
	await act(async () => {
		sendChatPromise = topicChatHarness.read().send("Read the topic")
	})
	await waitForHook(() => Boolean(topicChatHarness.read().chatTurns[0]?.toolCalls?.length))
	await act(async () => {
		topicChatHarness.read().stop()
		await sendChatPromise
	})
	// retain tool history without replaying the request
	expect(topicChatHarness.read().isStreaming).toBe(false)
	expect(topicChatHarness.read().chatTurns[0]?.toolCalls).toHaveLength(1)
	expect(chatPostCount).toBe(1)
})

test("a sent file joins the kept files on a topic's page and never in the new-topic chat", async () => {
	// reply to every send at once
	stubChatFetch(async (_url, init) =>
		init?.method === "POST" ? toChatReplyResponse("Read it.") : Response.json(toChatConversation()),
	)
	// send a kept file from a topic's page, which the api stores the file for
	setChatId({ kind: "private", topicId: "topic-1" })
	const topicChatHarness = await mountChatWithKeptFile({ topicId: "topic-1" })
	await waitForHook(() => topicChatHarness.read().isLoaded)
	await act(async () => topicChatHarness.read().send())
	expect(topicChatHarness.read().keptAttachments.map((keptAttachment) => keptAttachment.name)).toEqual(["notes.md"])
	// send the same file from the new-topic chat, where the api keeps nothing
	setChatId({ kind: "private", newTopic: true })
	const newTopicChatHarness = await mountChatWithKeptFile({ newTopic: true })
	await waitForHook(() => newTopicChatHarness.read().isLoaded)
	await act(async () => newTopicChatHarness.read().send())
	expect(newTopicChatHarness.read().chatTurns).toHaveLength(1)
	expect(newTopicChatHarness.read().keptAttachments).toEqual([])
})

test("the edit card overlays proposals and rereads authoritative settings after a save", async () => {
	// serve the authoritative Topic name
	let topicName = "Original"
	stubChatFetch(async (url) =>
		url.endsWith("/chat")
			? Response.json(toChatConversation())
			: Response.json(toTestTopicResponse({ name: topicName, canEdit: true })),
	)
	// mount and exercise the conversation
	const topicChatHarness = await mountTopicChat()
	await waitForHook(() => topicChatHarness.read().isLoaded)
	await act(async () => startEditingTopic("topic-1", { name: "Proposed" }))
	await waitForHook(() => Boolean(topicChatHarness.read().editableTopicDraft))
	expect(topicChatHarness.read().editableTopicDraft).toMatchObject({
		topicDraft: { name: "Proposed" },
		isTopicEditProposed: true,
	})
	// accept the edit and reload the saved Topic
	topicName = "Saved by server"
	await act(async () => {
		clearProposedTopicEdit()
		startEditingTopic("topic-1")
		publishTopicChanged("topic-1")
	})
	await waitForHook(() => topicChatHarness.read().editableTopicDraft?.topicDraft.name === topicName)
	expect(topicChatHarness.read().editableTopicDraft?.isTopicEditProposed).toBe(false)
})

// mount the universal hook in the browser harness
async function mountTopicChat(): Promise<HookTestHarness<TopicChat>> {
	// initialize the selected conversation and mount its hook
	activateChatAccount("account")
	setChatId({ kind: "private", topicId: "topic-1" })
	const topicChatHarness = await renderTestHook(() =>
		useTopicChat({ page: { topicId: "topic-1" }, onNotice: () => {} }),
	)
	// retain cleanup until the test finishes
	cleanups.push(topicChatHarness.close)
	return topicChatHarness
}
// mount a conversation whose composer holds one file marked to keep
async function mountChatWithKeptFile(page: ChatPage): Promise<HookTestHarness<TopicChat>> {
	activateChatAccount("account")
	const topicChatHarness = await renderTestHook(() => {
		const [keptAttachments, setKeptAttachments] = useState<KeptChatAttachment[]>([])
		return useTopicChat({
			page,
			attachmentState: {
				attachments: [{ kind: "text", name: "notes.md", text: "the notes", keep: true }],
				keptAttachments,
				setKeptAttachments,
				clearDraft: () => {},
			},
			onNotice: () => {},
		})
	})
	// retain cleanup until the test finishes
	cleanups.push(topicChatHarness.close)
	return topicChatHarness
}
// control conversation responses through the real client
function stubChatFetch(request: (url: string, init?: RequestInit) => Promise<Response>): void {
	// replace the request function for this test
	configureApiClient({ apiBaseUrl: "", showError: () => {} })
	globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => request(String(input), init)) as typeof fetch
}
// build a loaded private conversation
function toChatConversation(overrides: Partial<ChatConversation> = {}): ChatConversation {
	return {
		chatTurns: [],
		canChat: true,
		canEditTopic: true,
		isSignupRequired: false,
		isBudgetExhausted: false,
		isVoiceChatConfigured: false,
		keptAttachments: [],
		...overrides,
	}
}
// stream one answer through the response decoder
function toChatReplyResponse(text: string): Response {
	return new Response(
		new ReadableStream({
			start(controller) {
				controller.enqueue(new TextEncoder().encode(toChatReplyLineText({ type: "text", text })))
				controller.close()
			},
		}),
	)
}

test.each([true, false])(
	"a history page clears earlier grants only after access loss (%s)",
	async (hasLostChatAccess) => {
		// begin with recent history, a kept file and a pending edit
		stubChatFetch(async (historyUrl) => {
			if (historyUrl.includes("before=")) {
				const disabledChatPanel = toChatConversation({
					canChat: false,
					canEditTopic: false,
					isBudgetExhausted: !hasLostChatAccess,
				})
				return Response.json(disabledChatPanel, { status: hasLostChatAccess ? 404 : 200 })
			}
			return Response.json(
				toChatConversation({
					chatHistoryCursor: "earlier",
					keptAttachments: [{ id: "file", name: "Note", kind: "text", at: "2026-10-27T12:00:00Z" }],
					chatTurns: [
						{
							question: "Edit tags",
							answer: "Proposed",
							at: "2026-10-27T12:00:00Z",
							isSpoken: false,
							speaker: "host",
							podcastEpisodeChapter: null,
							answerLinkPreviews: [],
							attachments: [],
							linkPreviews: [],
							toolCalls: [{ toolName: "proposeTopicEdit", input: { tags: ["example"] }, output: "" }],
						},
					],
				}),
			)
		})
		// check the same mounted conversation on either side of the request
		const topicChatHarness = await mountTopicChat()
		await waitForHook(() => topicChatHarness.read().isLoaded)
		expect(topicChatHarness.read().chatTurns).toHaveLength(1)
		expect(topicChatHarness.read().keptAttachments).toHaveLength(1)
		expect(toTopicEdit("topic-1")?.proposedTopicEdit).toBeDefined()
		await act(async () => topicChatHarness.read().loadEarlierChatTurns?.())

		// A budget limit permits reading. Access loss removes every visible turn and the proposal.
		const updatedChat = topicChatHarness.read()
		expect(updatedChat.loadEarlierChatTurns).toBeUndefined()
		expect(updatedChat.chatTurns).toHaveLength(hasLostChatAccess ? 0 : 1)
		expect(updatedChat.keptAttachments).toHaveLength(hasLostChatAccess ? 0 : 1)
		if (hasLostChatAccess) {
			expect(updatedChat.canChat).toBe(false)
			expect(updatedChat.canEditTopic).toBe(false)
			expect(toTopicEdit("topic-1")?.proposedTopicEdit).toBeFalsy()
		}
	},
)

test("a tool result buffered before losing chat access cannot reopen an edit", async () => {
	// hold the reply even after the client aborts the original request
	const pendingChatReply = Promise.withResolvers<Response>()
	stubChatFetch(async (historyUrl, chatRequestOptions) => {
		if (chatRequestOptions?.method === "POST") {
			return pendingChatReply.promise
		}
		return historyUrl.includes("before=")
			? Response.json(toChatConversation({ canChat: false, canEditTopic: false }), { status: 404 })
			: Response.json(toChatConversation({ chatHistoryCursor: "earlier" }))
	})

	// trigger the denial while the proposal is still in transit
	const topicChatHarness = await mountTopicChat()
	await waitForHook(() => topicChatHarness.read().canChat)
	let pendingChatTurn: Promise<void> | undefined
	await act(async () => {
		pendingChatTurn = topicChatHarness.read().send("Update tags")
	})
	expect(topicChatHarness.read().isStreaming).toBe(true)
	await act(async () => topicChatHarness.read().loadEarlierChatTurns?.())

	// release the buffered proposal through the real stream decoder
	await act(async () => {
		pendingChatReply.resolve(
			new Response(
				toChatReplyLineText({
					type: "toolCalls",
					toolCalls: { topicSaves: [], topicSaveRejections: [], proposedTopicEdit: { tags: ["example"] } },
				}),
			),
		)
		await pendingChatTurn
	})
	expect(topicChatHarness.read().isStreaming).toBe(false)
	expect(topicChatHarness.read().chatTurns).toEqual([])
	expect(toTopicEdit("topic-1")?.proposedTopicEdit).toBeFalsy()
})

test.each([true, false])(
	"a delayed preview cannot restore revoked access or close another account's chat (%s)",
	async (hasSwitchedAccount) => {
		// hold the original reload until a later preview request has reported lost access
		const delayedChatReload = Promise.withResolvers<Response>()
		let historyReadCount = 0
		stubChatFetch(async (_chatUrl, chatRequestOptions) => {
			if (chatRequestOptions?.method === "POST") {
				return toChatReplyResponse("See https://example.test/report")
			}
			// Only the original account has a pending reload.
			historyReadCount++
			if (historyReadCount === 2 && !hasSwitchedAccount) {
				return delayedChatReload.promise
			}
			return historyReadCount > 2
				? Response.json(toChatConversation({ canChat: false, canEditTopic: false }), { status: 404 })
				: Response.json(toChatConversation())
		})

		// change accounts or reload the same conversation with the preview timer still pending
		const topicChatHarness = await mountTopicChat()
		await waitForHook(() => topicChatHarness.read().canChat)
		await act(async () => topicChatHarness.read().send("Share a link"))
		expect(topicChatHarness.read().chatTurns).toHaveLength(1)
		await act(async () => {
			if (hasSwitchedAccount) {
				activateChatAccount("second-account")
				setChatId({ kind: "private", topicId: "topic-1" })
			} else {
				topicChatHarness.read().reload()
			}
		})

		// The timer survives a reload but leaves with the account that requested it.
		await waitForHook(() => historyReadCount === 2)
		await act(async () => {
			await Bun.sleep(2600)
		})
		await waitForHook(() => topicChatHarness.read().isLoaded)
		expect(historyReadCount).toBe(hasSwitchedAccount ? 2 : 3)
		await act(async () => {
			delayedChatReload.resolve(Response.json(toChatConversation({ chatHistoryCursor: "stale" })))
			await Bun.sleep(0)
		})
		// reject even a successful response from before the revocation
		expect(topicChatHarness.read().canChat).toBe(hasSwitchedAccount)
		expect(topicChatHarness.read().canEditTopic).toBe(hasSwitchedAccount)
		expect(topicChatHarness.read().loadEarlierChatTurns).toBeUndefined()
		expect(topicChatHarness.read().chatTurns).toEqual([])
	},
	8000,
)

test("a later preview denial stops playback from an earlier page loaded after sending", async () => {
	// start a preview, load an older page and deny access on the next preview read
	let hasReadHistory = false
	stubChatFetch(async (historyUrl, chatRequestOptions) => {
		if (chatRequestOptions?.method === "POST") {
			return toChatReplyResponse("See https://example.test/report")
		}
		if (historyUrl.includes("before=")) {
			return Response.json(toChatConversation({ chatTurns: [toHistoryPageTurn("older")] }))
		}
		if (hasReadHistory) {
			return Response.json(toChatConversation({ canChat: false, canEditTopic: false }), { status: 404 })
		}
		hasReadHistory = true
		return Response.json(toChatConversation({ chatHistoryCursor: "earlier" }))
	})
	// play a turn the original preview callback could not see when it was scheduled
	const topicChatHarness = await mountTopicChat()
	await waitForHook(() => topicChatHarness.read().canChat)
	await act(async () => topicChatHarness.read().send("Share a link"))
	await act(async () => topicChatHarness.read().loadEarlierChatTurns?.())
	const earlierChatTurn = topicChatHarness.read().chatTurns[0]
	if (earlierChatTurn?.question !== "older") {
		throw Error("missing earlier Chat Turn")
	}
	// observe the playback stop separately from clearing the panel
	const playbackStateSpy = spyOn(spokenAnswers, "toSpokenAnswerState").mockImplementation((spokenAnswerKey) =>
		spokenAnswerKey === earlierChatTurn.spokenAnswerKey ? "playing" : "idle",
	)
	const stopPlaybackSpy = spyOn(spokenAnswers, "stopSpokenAnswerKey").mockImplementation(() => {})
	try {
		await act(async () => {
			await Bun.sleep(2600)
		})
		await waitForHook(() => !topicChatHarness.read().canChat)
		expect(topicChatHarness.read().chatTurns).toEqual([])
		expect(stopPlaybackSpy).toHaveBeenCalledWith(earlierChatTurn.spokenAnswerKey)
	} finally {
		playbackStateSpy.mockRestore()
		stopPlaybackSpy.mockRestore()
	}
}, 8000)

test("ignore a delayed preview denial after a newer successful history reload", async () => {
	// leave the first preview read in flight while reloading the same Topic
	const pendingPreview = Promise.withResolvers<Response>()
	let historyReadCount = 0
	stubChatFetch(async (_chatUrl, chatRequestOptions) => {
		if (chatRequestOptions?.method === "POST") {
			return toChatReplyResponse("See https://example.test/report")
		}
		historyReadCount++
		return historyReadCount === 2 ? pendingPreview.promise : Response.json(toChatConversation())
	})

	// wait for the timer to send the preview request, then replace the conversation
	const topicChatHarness = await mountTopicChat()
	await waitForHook(() => topicChatHarness.read().canChat)
	await act(async () => topicChatHarness.read().send("Share a link"))
	await act(async () => {
		await Bun.sleep(2600)
	})
	expect(historyReadCount).toBe(2)
	await act(async () => topicChatHarness.read().reload())
	await waitForHook(() => historyReadCount === 3 && topicChatHarness.read().canChat)

	// keep the new permissions even after the old preview receives a denial
	await act(async () => {
		pendingPreview.resolve(Response.json(toChatConversation({ canChat: false, canEditTopic: false }), { status: 404 }))
		await Bun.sleep(0)
	})
	expect(topicChatHarness.read().canChat).toBeTrue()
	expect(topicChatHarness.read().canEditTopic).toBeTrue()
}, 8000)

test("a clear confirmed during a reload opens the new empty conversation", async () => {
	// keep the clear and the pre-clear history in flight across an app reload
	const pendingChatClear = Promise.withResolvers<Response>()
	const historyBeforeClear = Promise.withResolvers<Response>()
	let historyReadCount = 0
	stubChatFetch(async (_chatUrl, chatRequestOptions) => {
		if (chatRequestOptions?.method === "DELETE") {
			return pendingChatClear.promise
		}
		historyReadCount++
		return historyReadCount === 2 ? historyBeforeClear.promise : Response.json(toChatConversation())
	})

	// finish the clear first, so the initial reload must be discarded
	const topicChatHarness = await mountTopicChat()
	await waitForHook(() => topicChatHarness.read().canChat)
	const chatClearResult = topicChatHarness.read().clear()
	await act(async () => topicChatHarness.read().reload())
	await waitForHook(() => historyReadCount === 2)
	await act(async () => {
		pendingChatClear.resolve(new Response(null, { status: 204 }))
		expect(await chatClearResult).toBe(true)
	})

	// The replacement load restores permissions without the cleared history.
	await waitForHook(() => topicChatHarness.read().canChat)
	await act(async () => {
		historyBeforeClear.resolve(Response.json(toChatConversation({ chatHistoryCursor: "stale" })))
		await Bun.sleep(0)
	})
	expect(historyReadCount).toBe(3)
	expect(topicChatHarness.read().isLoaded).toBe(true)
	expect(topicChatHarness.read().loadEarlierChatTurns).toBeUndefined()
	expect(topicChatHarness.read().chatTurns).toEqual([])
})

function toHistoryPageTurn(historyQuestion: string): ChatConversation["chatTurns"][number] {
	return {
		question: historyQuestion,
		answer: "reply",
		at: "2026-10-27T12:00:00Z",
		isSpoken: false,
		speaker: "host",
		podcastEpisodeChapter: null,
		answerLinkPreviews: [],
		attachments: [],
		linkPreviews: [],
	}
}

test("scrolling to the start twice loads one older page and keeps current turns at their virtual indices", async () => {
	// start with a cursor and return an earlier page when the list reaches its top
	const historyUrls: string[] = []
	stubChatFetch(async (historyUrl) => {
		const isEarlierPage = historyUrl.includes("before=turn-2")
		historyUrls.push(historyUrl)
		return Response.json(
			toChatConversation({
				chatHistoryCursor: isEarlierPage ? undefined : "turn-2",
				chatTurns: [toHistoryPageTurn(isEarlierPage ? "older" : "latest")],
			}),
		)
	})
	const topicChatHarness = await mountTopicChat()
	await waitForHook(() => topicChatHarness.read().isLoaded)

	// fire both notifications in the same frame
	const { firstChatTurnIndex, loadEarlierChatTurns, chatTurns } = topicChatHarness.read()
	await act(async () => {
		await Promise.all([loadEarlierChatTurns?.(), loadEarlierChatTurns?.()])
	})
	expect(historyUrls.filter((historyUrl) => historyUrl.includes("before="))).toHaveLength(1)
	expect(topicChatHarness.read().chatTurns.map((chatTurn) => chatTurn.question)).toEqual(["older", "latest"])
	expect(topicChatHarness.read().chatTurns[1]).toBe(chatTurns[0])
	expect(topicChatHarness.read().firstChatTurnIndex).toBe(firstChatTurnIndex - 1)
	expect(topicChatHarness.read().loadEarlierChatTurns).toBeUndefined()
})

// the link preview of an offer, with the same fixed words for every token in the head and on the card
import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as store from "@carlnotes/db/store"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { pageHeadRoute } from "../share/pageHead"
import { transferPageRoute } from "./transferPageRoute"

// the site's address, and a stub of the storage that keeps each card
const restoreAppUrl = saveEnvSettings(["BETTER_AUTH_URL"])
const cardBytesByStorageKey = new Map<string, Uint8Array>()
const attachmentExists = spyOn(store, "attachmentExists")
const getAttachmentBytes = spyOn(store, "getAttachmentBytes")
const uploadAttachment = spyOn(store, "uploadAttachment")
beforeEach(() => {
	// set the site's address, and start without a stored card or a cached value
	Bun.env.BETTER_AUTH_URL = "https://carlnotes.com"
	cardBytesByStorageKey.clear()
	stubRedisClient()

	// keep the cards in a map in place of the storage
	attachmentExists.mockImplementation(async (storageKey) => cardBytesByStorageKey.has(storageKey))
	getAttachmentBytes.mockImplementation(
		async (storageKey) => cardBytesByStorageKey.get(storageKey) as Uint8Array<ArrayBuffer>,
	)
	uploadAttachment.mockImplementation(
		async (storageKey, cardBytes) => void cardBytesByStorageKey.set(storageKey, cardBytes as Uint8Array),
	)
})

// put back what each test changed
afterEach(() => {
	restoreAppUrl()
	restoreRedisClient()
})

// put back the storage for the next test file
afterAll(() => {
	attachmentExists.mockRestore()
	getAttachmentBytes.mockRestore()
	uploadAttachment.mockRestore()
})

test("the head says the same for every offer, without a lookup, and keeps the page out of search results", async () => {
	const offerToken = `transfer-${crypto.randomUUID()}`
	const pageHeadResponse = await pageHeadRoute.request(`/invites/${offerToken}/head`)
	expect(await pageHeadResponse.json()).toEqual({
		title: "Take over an Inspection on CarlNotes",
		cardTitle: "Take over an Inspection on CarlNotes",
		description: "The first full inspection is already done.",
		canonicalUrl: null,
		cardUrl: `https://carlnotes.com/invite/${offerToken}`,
		imageUrl: expect.stringMatching(/^https:\/\/carlnotes\.com\/api\/topic-transfers\/preview\.png\?v=\w+$/),
		feedUrl: null,
		isIndexed: false,
		jsonLd: null,
	})
})

test("every offer shows one card, which is drawn once", async () => {
	// request the card at the address that the head names
	const pageHead = await (await pageHeadRoute.request(`/invites/transfer-${crypto.randomUUID()}/head`)).json()
	const cardPath = (pageHead as { imageUrl: string }).imageUrl.replace("https://carlnotes.com/api", "")
	const cardResponse = await transferPageRoute.request(cardPath)
	expect(cardResponse.status).toBe(200)
	expect(cardResponse.headers.get("Content-Type")).toBe("image/png")
	expect((await cardResponse.bytes()).slice(1, 4)).toEqual(new TextEncoder().encode("PNG"))

	// the next request reads the card from storage
	expect((await transferPageRoute.request(cardPath)).status).toBe(200)
	expect(cardBytesByStorageKey.size).toBe(1)
	expect(uploadAttachment).toHaveBeenCalledTimes(1)
})

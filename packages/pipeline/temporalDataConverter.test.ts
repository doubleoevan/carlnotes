// the Temporal data converter encrypts a payload and reads it back, reads a payload written before the codec as it is,
// and keeps a failure's message out of the failure that the Temporal server stores
import { expect, test } from "bun:test"
import { defaultPayloadConverter } from "@temporalio/common"
import {
	decodeArrayFromPayloads,
	decodeOptionalFailureToOptionalError,
	encodeErrorToFailure,
	encodeToPayloads,
	loadDataConverter,
} from "@temporalio/common/internal/internal-non-workflow"
import { encryptedPayloadCodec, TEMPORAL_DATA_CONVERTER } from "./temporalDataConverter"
import { failureConverter } from "./temporalFailureConverter"

// the data converter as the client and the Worker load it, and an activity's input that holds a repository's text
const dataConverter = loadDataConverter(TEMPORAL_DATA_CONVERTER)
const ACTIVITY_INPUT = { topicId: "topic-1", source: "export function listOrders() {}" }

test("a payload is stored encrypted and reads back as it was written", async () => {
	// the stored payload holds the marker and none of the input's text
	const [storedPayload] = (await encodeToPayloads(dataConverter, ACTIVITY_INPUT)) ?? []
	const storedBytes = Buffer.from(storedPayload?.data ?? [])
	expect(storedBytes.subarray(0, "enc2:test:".length).toString()).toBe("enc2:test:")
	expect(storedBytes.includes(Buffer.from("listOrders"))).toBe(false)

	// the read returns the input
	expect(await decodeArrayFromPayloads(dataConverter, storedPayload ? [storedPayload] : [])).toEqual([ACTIVITY_INPUT])
})

test("an encrypted payload requires authenticated bytes even when the plaintext is valid", async () => {
	// A missing marker cannot opt a tagged payload out of authentication.
	const plain = defaultPayloadConverter.toPayload(ACTIVITY_INPUT)
	const [encrypted] = await encryptedPayloadCodec.encode([plain])
	for (const data of [undefined, new Uint8Array(), plain.data]) {
		await expect(encryptedPayloadCodec.decode([{ metadata: encrypted?.metadata, data }])).rejects.toThrow(
			"Invalid encrypted Temporal payload",
		)
	}
})

test("a payload written before the codec reads as it is", async () => {
	const plainPayload = defaultPayloadConverter.toPayload(ACTIVITY_INPUT)
	expect(await encryptedPayloadCodec.decode([plainPayload])).toEqual([plainPayload])
	expect(await decodeArrayFromPayloads(dataConverter, [plainPayload])).toEqual([ACTIVITY_INPUT])
})

test("a failure's message and stack trace are stored encrypted and read back", async () => {
	// Verify the worker loads the privacy converter named by path before serializing repository errors.
	expect(dataConverter.failureConverter).toBe(failureConverter)
	// Check the stored failure for both the message and the trace.
	const storedFailure = await encodeErrorToFailure(dataConverter, new Error("listOrders runs a query per order"))
	expect(storedFailure.message).toBe("Encoded failure")
	expect(storedFailure.stackTrace).toBe("")
	expect(Buffer.from(storedFailure.encodedAttributes?.data ?? []).includes(Buffer.from("listOrders"))).toBe(false)

	// the read returns the error's message
	const readError = await decodeOptionalFailureToOptionalError(dataConverter, storedFailure)
	expect(readError?.message).toBe("listOrders runs a query per order")
})

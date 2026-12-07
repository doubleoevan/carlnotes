// the Temporal data converter that every client and Worker uses: a payload codec that encrypts each payload, such as an
// activity's input and result, a heartbeat's details, or a memo, and a failure converter that moves a failure's message
// and stack trace into a payload the codec encrypts. the Temporal server and its history hold no repository text
import { decryptPrivateBytes, encryptPrivateBytes, readPrivateBytesKeyId } from "@carlnotes/server/privateBytes"
import { type DataConverter, METADATA_ENCODING_KEY, type Payload, type PayloadCodec } from "@temporalio/common"
import { temporal } from "@temporalio/proto"

// the encoding in an encrypted payload's metadata, which tells it from a payload written before the codec
const ENCRYPTED_PAYLOAD_ENCODING = "binary/encrypted"

// the encrypted payload's metadata, and the protobuf message that a whole payload is serialized as before it is
// encrypted
const ENCRYPTED_PAYLOAD_METADATA = { [METADATA_ENCODING_KEY]: new TextEncoder().encode(ENCRYPTED_PAYLOAD_ENCODING) }
const PayloadMessage = temporal.api.common.v1.Payload

/**
 * A payload codec that encrypts each whole payload, its metadata included, under the encryption key ring's first key.
 * A decode returns a payload written before the codec as it is.
 */
export const encryptedPayloadCodec: PayloadCodec = {
	encode: async (payloads) =>
		payloads.map((payload) => ({
			metadata: ENCRYPTED_PAYLOAD_METADATA,
			data: encryptPrivateBytes(PayloadMessage.encode(payload).finish()),
		})),
	decode: async (payloads) => payloads.map(toDecryptedPayload),
}

/**
 * The data converter of every Temporal client and Worker. The Worker bundles the failure converter, named by path, into
 * the workflow code.
 */
export const TEMPORAL_DATA_CONVERTER: DataConverter = {
	payloadCodecs: [encryptedPayloadCodec],
	failureConverterPath: new URL("./temporalFailureConverter.ts", import.meta.url).pathname,
}

// the payload that an encrypted payload holds, or a payload written before the codec as it is
function toDecryptedPayload(payload: Payload): Payload {
	const encoding = new TextDecoder().decode(payload.metadata?.[METADATA_ENCODING_KEY] ?? undefined)
	if (encoding !== ENCRYPTED_PAYLOAD_ENCODING) {
		return payload
	}
	// Only untagged histories may contain plaintext.
	if (!payload.data || !readPrivateBytesKeyId(payload.data)) {
		throw new Error("Invalid encrypted Temporal payload")
	}
	return PayloadMessage.decode(decryptPrivateBytes(payload.data))
}

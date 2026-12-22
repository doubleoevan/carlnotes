import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto"
import {
	type InspectionRole,
	inspectionProviderPause,
	type ProviderCredential,
} from "@carlnotes/contracts/inspectionProviders"
import { bedrockAccess } from "./inspectionInventory"

export type InspectionInvocation = {
	ownerId: string
	inspectionId: string
	version: number
	credential: ProviderCredential
	modelId: string
	// only a tested model and supported effort can run
	role: InspectionRole
	effort: "high" | "xhigh"
	body: unknown
}

// Only this internal address can receive an invocation. The provider credential never enters an HTTP header.
function deriveInspectionAdapterKey(masterKey: string): Buffer {
	return createHmac("sha256", masterKey).update("inspection-adapter-v1").digest()
}
// each invocation uses a fresh nonce
function encryptedInvocation(adapterKey: Buffer, payload: unknown): { body: Buffer; requestNonce: Buffer } {
	const requestNonce = randomBytes(12)
	const cipher = createCipheriv("aes-256-gcm", adapterKey, requestNonce)
	cipher.setAAD(Buffer.from("invocation"))
	const body = Buffer.concat([
		requestNonce,
		cipher.update(JSON.stringify(payload)),
		cipher.final(),
		cipher.getAuthTag(),
	])
	return { body, requestNonce }
}
// the request nonce also binds the reply
function decryptInvocationResult(
	adapterKey: Buffer,
	associatedData: Buffer,
	sealedResponse: Buffer,
): { status?: number; result?: unknown; done?: boolean; rejection?: unknown } {
	const decipher = createDecipheriv("aes-256-gcm", adapterKey, sealedResponse.subarray(0, 12))
	decipher.setAAD(associatedData)
	decipher.setAuthTag(sealedResponse.subarray(-16))
	return JSON.parse(Buffer.concat([decipher.update(sealedResponse.subarray(12, -16)), decipher.final()]).toString())
}

export class InspectionProviderError extends Error {
	readonly reason
	readonly status?: number
	// Expose a bounded reason without the provider response.
	constructor(
		status?: number,
		readonly rejection?: "schema_enforcement_failed" | "data_retention",
	) {
		super("Inspection provider unavailable")
		this.reason = inspectionProviderPause(status)
		this.status = status
	}
}

type ChatInvocation = Omit<InspectionInvocation, "role" | "body"> & { role: "chat"; body: Record<string, unknown> }

// one authenticated request per connection probe, inspection role or chat dispatch
async function sendInvocation(
	invocation: InspectionInvocation | ChatInvocation,
	signal?: AbortSignal | null,
): Promise<{ response: Response; adapterKey: Buffer; requestNonce: Buffer }> {
	const { credential, ownerId, ...fields } = invocation
	const { LITELLM_MASTER_KEY: masterKey, LITELLM_BASE_URL: proxy } = Bun.env
	if (!masterKey || !proxy || masterKey.length < 16) {
		throw new Error("Missing inspection adapter settings")
	}
	// local development runs both services on the same host
	const url = new URL("/inspection", proxy)
	if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
		url.port = "4010"
	} else {
		// A sibling private network service. Never infer an external host from provider input.
		url.hostname = "inspection-adapter"
		url.port = "4010"
		url.protocol = "http:"
	}
	// assumed roles issue credentials for this owner only
	const providerAccess =
		credential.provider === "bedrock"
			? { region: credential.region, ...(await bedrockAccess(ownerId, credential, signal ?? undefined)) }
			: credential
	const adapterKey = deriveInspectionAdapterKey(masterKey)
	const { requestNonce, body } = encryptedInvocation(adapterKey, {
		...fields,
		ownerId,
		access: providerAccess,
		provider: credential.provider,
		expires: Math.floor(Date.now() / 1000) + 60,
	})
	const timeout = AbortSignal.timeout(920000)
	const response = await fetch(url, {
		method: "POST",
		body: new Uint8Array(body),
		redirect: "error",
		signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
	})
	if (!response.ok) {
		throw new Error("Inspection model route unavailable")
	}
	return { response, adapterKey, requestNonce }
}

/**
 * Invokes the adapter with a single provider and model from the grant.
 */
export async function invokeInspectionAdapter(
	invocation: InspectionInvocation,
	signal?: AbortSignal | null,
): Promise<Response> {
	// probes and inspection roles keep their original, single envelope
	const adapterReply = await sendInvocation(invocation, signal)
	return Response.json(await readInvocationResult(adapterReply))
}

// single responses and probes authenticate with the request nonce alone
async function readInvocationResult({
	response,
	adapterKey,
	requestNonce,
}: Awaited<ReturnType<typeof sendInvocation>>): Promise<unknown> {
	const {
		status,
		result: invocationResult,
		rejection,
	} = decryptInvocationResult(adapterKey, requestNonce, Buffer.from(await response.arrayBuffer()))
	if (!invocationResult || status) {
		// accept only definite rejections authenticated by the private adapter
		if (status === 400 && rejection === "schema_enforcement_failed") {
			throw new InspectionProviderError(status, rejection)
		}
		// distinguish a retention rejection from a permissions error
		if ((status === 400 || status === 403) && rejection === "data_retention") {
			throw new InspectionProviderError(status, rejection)
		}
		throw new InspectionProviderError(status)
	}
	return invocationResult
}

/**
 * Yields authenticated chat completions or deltas in order, including usage when available.
 */
export async function* invokeInspectionChat(
	invocation: ChatInvocation,
	signal?: AbortSignal | null,
): AsyncGenerator<unknown> {
	// non-streaming text moderation and attachment summaries use the existing result envelope
	const adapterReply = await sendInvocation(invocation, signal)
	if (invocation.body.stream !== true) {
		yield await readInvocationResult(adapterReply)
		return
	}
	const { response, adapterKey, requestNonce } = adapterReply
	// an empty response cannot attest completion
	if (!response.body) {
		throw new InspectionProviderError()
	}

	// an authenticated end frame distinguishes completion from a truncated stream
	let pendingFrameText = ""
	let expectedFrameSequence = 0n
	for await (const responseChunk of response.body) {
		pendingFrameText += Buffer.from(responseChunk).toString("ascii")
		let frameEndIndex = pendingFrameText.indexOf("\n")
		while (frameEndIndex >= 0) {
			// bind each frame to this request and its expected position
			const frameSequenceBytes = Buffer.alloc(8)
			frameSequenceBytes.writeBigUInt64BE(expectedFrameSequence++)
			const sealedFrame = Buffer.from(pendingFrameText.slice(0, frameEndIndex), "base64")
			const {
				status: providerStatus,
				result: providerFrame,
				done: isStreamComplete,
			} = decryptInvocationResult(adapterKey, Buffer.concat([requestNonce, frameSequenceBytes]), sealedFrame)
			// a transport EOF alone cannot complete a turn
			if (isStreamComplete === true) {
				return
			}
			if (!providerFrame || providerStatus) {
				throw new InspectionProviderError(providerStatus)
			}

			// pass through each verified delta without waiting for the remaining response
			yield providerFrame
			pendingFrameText = pendingFrameText.slice(frameEndIndex + 1)
			frameEndIndex = pendingFrameText.indexOf("\n")
		}
	}
	throw new InspectionProviderError()
}

type Probe = Pick<InspectionInvocation, "ownerId" | "credential" | "modelId" | "role"> & {
	prompt: string
	effort?: "high" | "xhigh"
}
export async function probeInspectionRole({ prompt, effort, ...probe }: Probe, signal?: AbortSignal): Promise<void> {
	const body = { messages: [{ role: "user", content: prompt }], max_tokens: 128 }
	const response = await invokeInspectionAdapter(
		{ ...probe, inspectionId: `connect-${crypto.randomUUID()}`, version: 1, body, effort: effort ?? "high" },
		signal ? AbortSignal.any([signal, AbortSignal.timeout(45000)]) : AbortSignal.timeout(45000),
	)
	const output = (await response.json()) as { content?: unknown[]; choices?: unknown[] }
	if (!(output.content?.length || output.choices?.length)) {
		throw new Error("Provider check incomplete")
	}
}

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto"
import type { InspectionRole, ProviderCredential } from "@carlnotes/contracts/inspectionProviders"
import { inspectionProviderPause } from "@carlnotes/contracts/inspectionProviders"
import { bedrockAccess } from "./inspectionInventory"

export type InspectionInvocation = {
	ownerId: string
	inspectionId: string
	version: number
	credential: ProviderCredential
	modelId: string
	role: InspectionRole
	effort: "high" | "xhigh"
	body: unknown
}

// Only this internal address can receive an invocation. The provider credential never enters an HTTP header.
function deriveInspectionAdapterKey(masterKey: string): Buffer {
	return createHmac("sha256", masterKey).update("inspection-adapter-v1").digest()
}
function encryptedInvocation(key: Buffer, payload: unknown): { body: Buffer; nonce: Buffer } {
	const nonce = randomBytes(12)
	const cipher = createCipheriv("aes-256-gcm", key, nonce)
	cipher.setAAD(Buffer.from("invocation"))
	const body = Buffer.concat([nonce, cipher.update(JSON.stringify(payload)), cipher.final(), cipher.getAuthTag()])
	return { body, nonce }
}
function decryptInvocationResult(key: Buffer, nonce: Buffer, packet: Buffer): { status?: number; result?: unknown } {
	const decipher = createDecipheriv("aes-256-gcm", key, packet.subarray(0, 12))
	decipher.setAAD(nonce)
	decipher.setAuthTag(packet.subarray(-16))
	return JSON.parse(Buffer.concat([decipher.update(packet.subarray(12, -16)), decipher.final()]).toString())
}

export class InspectionProviderError extends Error {
	readonly reason
	constructor(status?: number) {
		super("Inspection provider unavailable")
		this.reason = inspectionProviderPause(status)
	}
}

/** The adapter resolves one provider and one model. A rejected grant never reaches a platform SDK. */
export async function invokeInspectionAdapter(
	invocation: InspectionInvocation,
	signal?: AbortSignal | null,
): Promise<Response> {
	const { credential, ownerId, ...fields } = invocation
	const { LITELLM_MASTER_KEY: masterKey, LITELLM_BASE_URL: proxy } = Bun.env
	if (!masterKey || !proxy || masterKey.length < 16) {
		throw new Error("Missing inspection adapter settings")
	}
	const url = new URL("/inspection", proxy)
	if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
		url.port = "4010"
	} else {
		// A sibling private network service. Never infer an external host from provider input.
		url.hostname = "inspection-adapter"
		url.port = "4010"
		url.protocol = "http:"
	}
	const access =
		credential.provider === "bedrock"
			? { region: credential.region, ...(await bedrockAccess(ownerId, credential, signal ?? undefined)) }
			: credential
	const key = deriveInspectionAdapterKey(masterKey)
	const { nonce, body } = encryptedInvocation(key, {
		...fields,
		ownerId,
		access,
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
	const { status, result } = decryptInvocationResult(key, nonce, Buffer.from(await response.arrayBuffer()))
	if (!result || status) {
		throw new InspectionProviderError(status)
	}
	return Response.json(result)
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

import { createSign } from "node:crypto"
import { BedrockClient, ListFoundationModelsCommand, ListInferenceProfilesCommand } from "@aws-sdk/client-bedrock"
import { AssumeRoleCommand, STSClient } from "@aws-sdk/client-sts"
import { type InventoryModel, inventoryModel, type ProviderCredential } from "@carlnotes/contracts/inspectionProviders"
import { z } from "zod"
import { toAuthSecretSignature } from "./hmac"
import { toTimeLimitedSignal } from "./timeLimitedSignal"

type Bedrock = Extract<ProviderCredential, { provider: "bedrock" }>
type Vertex = Extract<ProviderCredential, { provider: "vertex" }>
const endpoint = "https://oauth2.googleapis.com/token"
const capability = z.object({ supported: z.boolean() }).nullish()
const modelPage = z.object({
	data: z.array(
		z.object({
			id: inventoryModel.shape.id,
			capabilities: z
				.object({
					effort: z.object({ supported: z.boolean().optional(), high: capability, xhigh: capability }).nullish(),
				})
				.nullish(),
		}),
	),
	has_more: z.boolean().optional(),
	last_id: z.string().nullish(),
})
const vertexPage = z.object({
	publisherModels: z.array(z.object({ name: z.string() })).default([]),
	nextPageToken: z.string().optional(),
})

// how long a provider may take to list its models
const INVENTORY_TIMEOUT_MS = 15_000

// Restrict each session to the named cloud and refuse redirects before attaching any authentication.
async function request(url: URL, options: RequestInit, signal?: AbortSignal): Promise<unknown> {
	const requestSignal = toTimeLimitedSignal(INVENTORY_TIMEOUT_MS, signal)
	const response = await fetch(url, { ...options, redirect: "error", signal: requestSignal })
	if (!response.ok) {
		throw new Error("Provider request refused")
	}
	return response.json()
}

export function providerContext(credential: ProviderCredential): string {
	// select the credential scope
	switch (credential.provider) {
		case "bedrock":
			return credential.region
		// identify the vertex project and location
		case "vertex":
			return [credential.project, credential.location, "anthropic"].join("/")
		default:
			return credential.provider
	}
}

export function externalInspectionId(ownerId: string): string {
	return toAuthSecretSignature({
		purpose: "inspection role",
		value: `inspection-role:${ownerId}`,
		encoding: "base64url",
	})
}

export async function bedrockAccess(
	ownerId: string,
	credential: Bedrock,
	signal?: AbortSignal,
): Promise<{ accessKeyId: string; secretAccessKey: string; sessionToken?: string }> {
	const { region, access } = credential
	if (!("roleArn" in access)) {
		return access
	}
	// An explicitly trusted role and account-specific external ID are both required.
	const client = new STSClient({ region, maxAttempts: 1, ignoreConfiguredEndpointUrls: true })
	try {
		const { Credentials: session } = await client.send(
			new AssumeRoleCommand({
				RoleArn: access.roleArn,
				RoleSessionName: "CarlNotesInspection",
				ExternalId: externalInspectionId(ownerId),
				DurationSeconds: 900,
			}),
			{ abortSignal: toTimeLimitedSignal(INVENTORY_TIMEOUT_MS, signal) },
		)
		if (!session?.AccessKeyId || !session.SecretAccessKey || !session.SessionToken) {
			throw new Error("Role unavailable")
		}
		return {
			accessKeyId: session.AccessKeyId,
			secretAccessKey: session.SecretAccessKey,
			sessionToken: session.SessionToken,
		}
	} finally {
		client.destroy()
	}
}

async function vertexAccess(credential: Vertex, signal?: AbortSignal): Promise<string> {
	const issued = Math.floor(Date.now() / 1000)
	const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url")
	const unsigned = [
		encode({ alg: "RS256", typ: "JWT" }),
		encode({
			iss: credential.clientEmail,
			scope: "https://www.googleapis.com/auth/cloud-platform",
			aud: endpoint,
			iat: issued,
			exp: issued + 900,
		}),
	].join(".")
	const signature = createSign("RSA-SHA256").update(unsigned).sign(credential.privateKey, "base64url")
	const body = new URLSearchParams({
		grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
		assertion: `${unsigned}.${signature}`,
	})
	return z
		.object({ access_token: z.string().min(10) })
		.parse(await request(new URL(endpoint), { method: "POST", body }, signal)).access_token
}

type Page = { models: InventoryModel[]; next?: string | null }
// A repeated cursor or a partial page must never authorize a model from an incomplete response.
export async function readInventoryPages(read: (cursor?: string) => Promise<Page>): Promise<InventoryModel[]> {
	// track models and pagination cursors
	const models = new Map<string, InventoryModel>()
	const cursors = new Set<string>()
	let cursor: string | undefined
	for (let page = 0; page < 200; page++) {
		// merge the next page by model id
		const { models: items, next } = await read(cursor)
		for (const item of items) {
			models.set(item.id, inventoryModel.parse(item))
		}
		// return only a complete inventory
		if (!next) {
			return [...models.values()].sort((a, b) => a.id.localeCompare(b.id))
		}
		if (cursors.has(next)) {
			break
		}
		// advance to the unseen cursor
		cursors.add(next)
		cursor = next
	}
	throw new Error("Incomplete model inventory")
}

async function bedrockModels(ownerId: string, credential: Bedrock, signal?: AbortSignal): Promise<InventoryModel[]> {
	const credentials = await bedrockAccess(ownerId, credential, signal)
	const client = new BedrockClient({
		region: credential.region,
		credentials,
		maxAttempts: 1,
		ignoreConfiguredEndpointUrls: true,
	})
	try {
		const { modelSummaries } = await client.send(new ListFoundationModelsCommand({ byOutputModality: "TEXT" }), {
			abortSignal: toTimeLimitedSignal(INVENTORY_TIMEOUT_MS, signal),
		})
		return await readInventoryPages(async (nextToken) => {
			const response = await client.send(new ListInferenceProfilesCommand({ nextToken }), {
				abortSignal: toTimeLimitedSignal(INVENTORY_TIMEOUT_MS, signal),
			})
			// collect inference profiles and available models
			const ids = (response.inferenceProfileSummaries ?? []).map((p) => p.inferenceProfileId)
			if (!nextToken) {
				ids.push(...(modelSummaries ?? []).map((m) => m.modelId))
			}
			return { models: ids.flatMap((id) => (id ? [{ id, efforts: null }] : [])), next: response.nextToken }
		})
	} finally {
		// release the client
		client.destroy()
	}
}

async function vertexModels(credential: Vertex, signal?: AbortSignal): Promise<InventoryModel[]> {
	// authorize the vertex inventory request
	const token = await vertexAccess(credential, signal)
	return readInventoryPages(async (cursor) => {
		const url = new URL(`https://${credential.location}-aiplatform.googleapis.com/v1beta1/publishers/anthropic/models`)
		// forward the page token
		if (cursor) {
			url.searchParams.set("pageToken", cursor)
		}
		// read and validate the publisher models
		const headers = { Authorization: `Bearer ${token}`, "x-goog-user-project": credential.project }
		const page = vertexPage.parse(await request(url, { headers }, signal))
		return {
			models: page.publisherModels
				.filter((m) => m.name.startsWith("publishers/anthropic/models/"))
				.map((m) => ({ id: m.name.slice("publishers/anthropic/models/".length), efforts: null })),
			next: page.nextPageToken,
		}
	})
}

export function readProviderPage(raw: unknown): Page {
	// require a cursor when more models remain
	const page = modelPage.parse(raw)
	const next = page.has_more ? (page.last_id ?? page.data.at(-1)?.id) : undefined
	if (page.has_more && !next) {
		throw new Error("Missing model cursor")
	}
	// extract supported effort levels
	const models = page.data.map(({ id, capabilities }): InventoryModel => {
		const effort = capabilities?.effort
		if (!effort || (!effort.high && !effort.xhigh && effort.supported !== false)) {
			return { id, efforts: null }
		}
		// keep the available high effort options
		const efforts = (["high", "xhigh"] as const).filter(
			(level) => effort.supported !== false && effort[level]?.supported,
		)
		return { id, efforts }
	})
	return { models, next }
}

/** Inventory proves visibility only. The catalog and probes must independently verify execution. */
export async function discoverInspectionModels(
	ownerId: string,
	credential: ProviderCredential,
	signal?: AbortSignal,
): Promise<InventoryModel[]> {
	try {
		// use the cloud provider clients
		if (credential.provider === "bedrock") {
			return await bedrockModels(ownerId, credential, signal)
		}
		if (credential.provider === "vertex") {
			return await vertexModels(credential, signal)
		}
		// select the provider authentication scheme
		const anthropic = credential.provider === "anthropic"
		const headers: Record<string, string> = anthropic
			? { "x-api-key": credential.apiKey, "anthropic-version": "2023-06-01" }
			: { Authorization: `Bearer ${credential.apiKey}` }
		return await readInventoryPages(async (cursor) => {
			// build the next model list request
			const url = new URL(anthropic ? "https://api.anthropic.com/v1/models" : "https://api.openai.com/v1/models")
			if (cursor) {
				url.searchParams.set(anthropic ? "after_id" : "after", cursor)
			}
			return readProviderPage(await request(url, { headers }, signal))
		})
	} catch {
		// SDK errors can contain request headers, URLs and parts of the supplied credential.
		throw new Error("Could not verify the provider's model list. Check access and try again.")
	}
}

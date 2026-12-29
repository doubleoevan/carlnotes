import { createSign } from "node:crypto"
import { z } from "zod"
import { fetchPublicUrl } from "./publicFetch"

const target = "carlnotes/skills"
const permissions = { metadata: "read", contents: "write", pull_requests: "write", actions: "read" } as const
const grants = z.record(z.string(), z.string())
const identity = z.object({
	id: z.number().int().positive(),
	full_name: z.literal(target),
	owner: z.object({ id: z.number().int().positive(), login: z.literal("carlnotes") }),
	private: z.literal(false),
	archived: z.literal(false),
	default_branch: z.literal("main"),
})
const installation = z.object({
	id: z.number().int().positive(),
	account: z.object({ id: z.number(), login: z.literal("carlnotes") }),
	repository_selection: z.literal("selected"),
	permissions: grants,
	suspended_at: z.null(),
})
const token = z.object({
	token: z.string().min(1),
	permissions: grants,
	expires_at: z.iso.datetime(),
	repositories: z.array(identity).length(1).optional(),
})
const config = z.object({
	SKILLS_REPOSITORY: z.literal(target),
	SKILLS_GITHUB_APP_CLIENT_ID: z.string().min(1),
	SKILLS_GITHUB_APP_PRIVATE_KEY: z.string().min(1),
})
type SkillSettings = z.infer<typeof config>
export type SkillAccess = {
	id: number
	ownerId: number
	slug: string
	key: string
	signal: AbortSignal
	send: Transport
}
type Transport = (url: string, options: RequestInit) => Promise<Response>

/** Keep exception text and provider bodies out of the console. */
export class PublicationWait extends Error {}
function exactGrants(actual: Record<string, string>, expected: Record<string, string> = permissions): boolean {
	return (
		Object.keys(actual).length === Object.keys(expected).length &&
		Object.entries(expected).every(([key, value]) => actual[key] === value)
	)
}

export function skillPublisherConfigured(settings: unknown) {
	return config.safeParse(settings).success
}
function sign(settings: SkillSettings): string {
	// Sign a short-lived installation request with the dedicated App identity.
	const now = Math.floor(Date.now() / 1000)
	const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url")
	const input =
		encode({ alg: "RS256", typ: "JWT" }) +
		"." +
		encode({ iat: now - 60, exp: now + 540, iss: settings.SKILLS_GITHUB_APP_CLIENT_ID })
	// Sign the short-lived App assertion without logging its contents.
	return (
		input +
		"." +
		createSign("RSA-SHA256")
			.update(input)
			.sign(settings.SKILLS_GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, "\n"), "base64url")
	)
}

// Confine every authenticated request to a fixed GitHub API origin.
async function request(
	send: Transport,
	signal: AbortSignal,
	key: string,
	path: string,
	method: string,
	body?: unknown,
) {
	signal.throwIfAborted()
	if (!/^\/[A-Za-z0-9._/:?=,&%+-]+$/.test(path) || path.includes("..")) {
		throw Error("Invalid route")
	}
	const response = await send(`https://api.github.com${path}`, {
		redirect: "manual",
		method,
		headers: {
			Authorization: `Bearer ${key}`,
			Accept: "application/vnd.github+json",
			"User-Agent": "CarlNotes-Skills",
			"Content-Type": "application/json",
		},
		body: body === undefined ? undefined : JSON.stringify(body),
		signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
	})
	if (response.headers.get("link")?.includes('rel="next"') && !path.includes("/runs?") && !path.includes("/commits?")) {
		throw new PublicationWait("Incomplete GitHub inventory")
	}
	return response
}
// Reject redirects and upstream errors without returning their bodies.
async function read(response: Response): Promise<unknown> {
	if (!response.ok) {
		throw new PublicationWait(`GitHub request unavailable (${response.status})`)
	}
	return response.json()
}

/** Verify the App and its whole inventory before minting the one writer. */
export async function authorizeSkills(
	settings: unknown,
	signal: AbortSignal,
	pinned: number | null,
	send: Transport = fetchPublicUrl,
	signer = sign,
): Promise<SkillAccess> {
	const parsed = config.safeParse(settings)
	if (!parsed.success) {
		throw new PublicationWait("Configure the three Skill publisher settings")
	}
	const jwt = signer(parsed.data)
	const appRead = async (path: string, body?: unknown) =>
		read(await request(send, signal, jwt, path, body ? "POST" : "GET", body))
	// Refuse incomplete pages or any additional permission.
	const app = z
		.object({
			client_id: z.literal(parsed.data.SKILLS_GITHUB_APP_CLIENT_ID),
			slug: z.string().regex(/^[\w-]+$/),
			permissions: grants,
		})
		.parse(await appRead("/app"))
	const [installed] = z
		.array(installation)
		.length(1)
		.parse(await appRead("/app/installations?per_page=100"))
	// Require identical App and installation grants.
	if (!installed || !exactGrants(app.permissions) || !exactGrants(installed.permissions)) {
		throw new PublicationWait("Check the App grants and selected repository")
	}
	const path = `/app/installations/${installed.id}/access_tokens`
	const inventory = token.parse(await appRead(path, { permissions: { metadata: "read" } }))
	let repo: z.infer<typeof identity>
	let revoked: Response
	// List the installation without narrowing its visible repositories.
	try {
		if (!exactGrants(inventory.permissions, { metadata: "read" })) {
			throw new PublicationWait("Inventory permission mismatch")
		}
		const repos = z
			.object({ total_count: z.literal(1), repositories: z.array(identity).length(1) })
			.parse(await read(await request(send, signal, inventory.token, "/installation/repositories?per_page=100", "GET")))
		// Retain only the verified public target.
		repo = repos.repositories[0]!
	} finally {
		revoked = await request(send, AbortSignal.timeout(5000), inventory.token, "/installation/token", "DELETE")
	}
	if (!revoked.ok) {
		throw new PublicationWait("Could not revoke the inventory token")
	}
	// Pin immutable IDs before allowing a repository operation.
	if (repo.owner.id !== installed.account.id || (pinned !== null && repo.id !== pinned)) {
		throw new PublicationWait("Repository identity changed")
	}
	const scoped = token.parse(await appRead(path, { permissions, repository_ids: [repo.id] }))
	const known = scoped.repositories?.[0]
	// Check the actual token scope and lifetime.
	if (
		known?.id !== repo.id ||
		known.owner.id !== repo.owner.id ||
		!exactGrants(scoped.permissions) ||
		Date.parse(scoped.expires_at) < Date.now() + 60000
	) {
		throw new PublicationWait("Unexpected installation token scope")
	}
	// Pass the scoped token only to the publisher.
	return { id: repo.id, ownerId: repo.owner.id, slug: app.slug, key: scoped.token, signal, send }
}

/** Refuse default-branch mutation routes even when a caller makes a mistake. */
export async function github(
	access: SkillAccess,
	path: string,
	method: "GET" | "POST" | "PATCH" = "GET",
	body?: unknown,
	optional = false,
): Promise<unknown> {
	if (
		method !== "GET" &&
		!/^\/(git\/(trees|commits|refs|refs\/heads\/publish\/[a-z0-9-]+)|pulls(?:\/[1-9][0-9]*)?|graphql)$/.test(path)
	) {
		throw Error("Forbidden repository operation")
	}
	// Confine new refs to the publisher namespace.
	if (
		path === "/git/refs" &&
		!(typeof body === "object" && body && "ref" in body && /^refs\/heads\/publish\/[a-z0-9-]+$/.test(String(body.ref)))
	) {
		throw Error("Invalid destination")
	}
	const response = await request(
		access.send,
		access.signal,
		access.key,
		path === "/graphql" ? path : `/repos/${target}${path}`,
		method,
		body,
	)
	if (optional && response.status === 404) {
		return null
	}
	return read(response)
}

export async function artifactBytes(access: SkillAccess, id: number): Promise<Uint8Array> {
	const redirect = await request(
		access.send,
		access.signal,
		access.key,
		`/repos/${target}/actions/artifacts/${id}/zip`,
		"GET",
	)
	if (redirect.status !== 302) {
		throw Error("Missing download")
	}
	const url = new URL(redirect.headers.get("location") ?? "")
	// Accept only the signed artifact storage destination.
	if (
		url.protocol !== "https:" ||
		url.username ||
		url.password ||
		url.port ||
		// Limit the destination to the artifact service.
		!/(\.blob\.core\.windows\.net|\.actions\.githubusercontent\.com)$/.test(url.hostname)
	) {
		throw Error("Invalid download")
	}
	// Fetch the signed object without credentials or another redirect.
	const response = await access.send(url.href, {
		redirect: "manual",
		signal: AbortSignal.any([access.signal, AbortSignal.timeout(15000)]),
	})
	if (!response.ok || !response.body) {
		throw Error("Missing result")
	}
	// Limit downloads while streaming, regardless of the declared length.
	const chunks: Uint8Array[] = []
	let length = 0
	for await (const chunk of response.body) {
		length += chunk.byteLength
		if (length > 512000) {
			throw Error("Oversized result")
		}
		// Retain only bytes within the limit.
		chunks.push(chunk)
	}
	return Buffer.concat(chunks)
}

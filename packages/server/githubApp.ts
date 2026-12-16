import { createHash, createHmac, createSign, randomBytes, timingSafeEqual } from "node:crypto"
import { z } from "zod"
import { appUrl } from "./appUrl"
import { runWithConcurrency } from "./concurrency"
import { toAuthSecretSignature } from "./hmac"

// GitHub App identity is separate from login and from the public repository token.
const appSettings = z.object({
	GITHUB_APP_ID: z.string().regex(/^\d+$/),
	GITHUB_APP_SLUG: z.string().regex(/^[a-z0-9-]+$/),
	GITHUB_APP_CLIENT_ID: z.string().min(1),
	GITHUB_APP_CLIENT_SECRET: z.string().min(1),
	GITHUB_APP_PRIVATE_KEY: z.string().min(1),
	GITHUB_APP_WEBHOOK_SECRET: z.string().min(1),
})
function settings(): z.infer<typeof appSettings> {
	const config = appSettings.safeParse(Bun.env)
	if (!config.success) {
		throw new Error("GitHub App configuration is incomplete")
	}
	return config.data
}

/** Verify the exact bytes before parsing or routing an installation event. */
export function isGitHubAppDelivery(body: Uint8Array, signature: string): boolean {
	if (!/^sha256=[0-9a-f]{64}$/.test(signature)) {
		return false
	}
	const expected = createHmac("sha256", settings().GITHUB_APP_WEBHOOK_SECRET).update(body).digest()
	return timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"))
}

/** Bind both legs of setup to the current authenticated session and a one-use database nonce. */
export function githubSetupState(
	userId: string,
	sessionId: string,
	stage: "install" | "authorize",
	nonce = randomBytes(32).toString("base64url"),
): string {
	const signature = toAuthSecretSignature({
		value: JSON.stringify(["github-app", stage, userId, sessionId, nonce]),
		purpose: "GitHub App setup",
		encoding: "base64url",
	})
	return `${nonce}.${signature}`
}
// derive a verifier from the state
function verifier(state: string): string {
	return toAuthSecretSignature({ value: `github-pkce:${state}`, purpose: "GitHub App PKCE", encoding: "base64url" })
}
// build the callback url
function callback(): string {
	return `${appUrl()}/api/github-app/callback`
}

/** Return the installation page, or the separate authorization request after setup. */
export function githubSetupUrl(state: string, stage: "install" | "authorize"): string {
	// choose the installation or authorization endpoint
	const config = settings()
	const url =
		stage === "install"
			? new URL(`https://github.com/apps/${config.GITHUB_APP_SLUG}/installations/new`)
			: new URL("https://github.com/login/oauth/authorize")
	// attach the state to either request
	url.searchParams.set("state", state)
	if (stage === "authorize") {
		// supply the client and challenge parameters
		url.searchParams.set("client_id", config.GITHUB_APP_CLIENT_ID)
		url.searchParams.set("redirect_uri", callback())
		url.searchParams.set("code_challenge_method", "S256")
		url.searchParams.set("code_challenge", createHash("sha256").update(verifier(state)).digest("base64url"))
	}
	return url.href
}

// Reject redirects from token endpoints. Never attach provider response bodies to errors.
async function githubJson<T>(url: string, schema: z.ZodType<T>, token: string | null, body?: object): Promise<T> {
	const headers = new Headers({
		Accept: "application/json",
		"User-Agent": "CarlNotes",
		"Content-Type": "application/json",
	})
	if (token) {
		headers.set("Authorization", `Bearer ${token}`)
	}
	const response = await fetch(url, {
		method: body ? "POST" : "GET",
		body: body ? JSON.stringify(body) : undefined,
		headers,
		redirect: "error",
		signal: AbortSignal.timeout(15000),
	})
	// treat a 404 as unavailable GitHub access
	if (response.status === 404) {
		throw new GitHubAccessRemovedError("GitHub access unavailable")
	}
	if (!response.ok) {
		throw new Error("GitHub App authorization failed")
	}
	// validate the response body
	const parsed = schema.safeParse(await response.json().catch(() => null))
	if (!parsed.success) {
		throw new Error("GitHub App returned an invalid response")
	}
	return parsed.data
}

const repository = z.object({
	id: z.number().int().positive(),
	full_name: z.string().min(3),
	private: z.boolean(),
	archived: z.boolean(),
	permissions: z.object({ pull: z.boolean() }).optional(),
})
type AuthorizedRepository = z.infer<typeof repository>

// GitHub can return HTTP 200 for a rejected OAuth exchange. Only these failures require operator action.
export class GitHubAppConfigurationError extends Error {}

/** Exchange once and enumerate only repositories accessible to both the installer and the installation. */
export async function listAuthorizedRepositories(
	state: string,
	code: string,
	installationId: number,
): Promise<{ githubUserId: number; authorizedRepositories: AuthorizedRepository[] }> {
	const config = settings()
	await verifyGitHubAppIdentity()
	const exchange = await githubJson(
		"https://github.com/login/oauth/access_token",
		z.union([
			z.object({ error: z.enum(["incorrect_client_credentials", "redirect_uri_mismatch"]) }),
			z.object({ access_token: z.string().min(1) }),
		]),
		null,
		{
			client_id: config.GITHUB_APP_CLIENT_ID,
			client_secret: config.GITHUB_APP_CLIENT_SECRET,
			code,
			redirect_uri: callback(),
			code_verifier: verifier(state),
		},
	)
	if ("error" in exchange) {
		throw new GitHubAppConfigurationError(exchange.error)
	}

	// Never forward the OAuth response or token to the browser.
	// Keep the verified account ID, never its OAuth access token.
	const user = await githubJson(
		"https://api.github.com/user",
		z.object({ id: z.number().int().positive() }),
		exchange.access_token,
	)
	// read the installation size before scheduling any more requests
	const repositoryPageSchema = z.object({
		total_count: z.number().int().nonnegative(),
		repositories: z.array(repository),
	})
	const loadPage = (page: number): Promise<z.infer<typeof repositoryPageSchema>> =>
		githubJson(
			`https://api.github.com/user/installations/${installationId}/repositories?per_page=100&page=${page}`,
			repositoryPageSchema,
			exchange.access_token,
		)
	const first = await loadPage(1)
	if (first.total_count >= 10000) {
		throw new Error("GitHub repository list exceeded the selection limit")
	}

	// retain provider order and reject the entire selection on a failed page
	const pageCount = Math.max(1, Math.ceil(first.total_count / 100))
	const remaining = Array.from({ length: pageCount - 1 }, (_, index) => index + 2)
	const pages = [
		first,
		...(await runWithConcurrency(remaining, 4, loadPage).catch((error: unknown) => {
			// Concurrent access failures still mean the installation is gone. Keep all causes for diagnostics.
			if (
				error instanceof AggregateError &&
				error.errors.every((reason) => reason instanceof GitHubAccessRemovedError)
			) {
				throw new GitHubAccessRemovedError("GitHub access unavailable", { cause: error })
			}
			throw error
		})),
	]
	// A changing installation or a short page cannot establish a complete selection.
	if (
		pages.some(
			(page, index) =>
				page.total_count !== first.total_count ||
				page.repositories.length !== Math.min(100, first.total_count - index * 100),
		)
	) {
		throw new Error("GitHub repository list changed while loading")
	}
	// A repository moving between pages can duplicate an id without changing the count.
	const ids = new Set(pages.flatMap((page) => page.repositories.map((row) => row.id)))
	if (ids.size !== first.total_count) {
		throw new Error("GitHub repository list changed while loading")
	}
	const authorizedRepositories = pages.flatMap((page) =>
		page.repositories.filter((row) => !row.archived && row.permissions?.pull !== false),
	)
	return { githubUserId: user.id, authorizedRepositories }
}

// Sign a short-lived App JWT. Only the installation endpoint ever sees it.
function appJwt(): string {
	const { GITHUB_APP_CLIENT_ID, GITHUB_APP_PRIVATE_KEY } = settings()
	const now = Math.floor(Date.now() / 1000)
	const encode = (value: object): string => Buffer.from(JSON.stringify(value)).toString("base64url")
	const input = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iss: GITHUB_APP_CLIENT_ID, iat: now - 60, exp: now + 540 })}`
	const signature = createSign("RSA-SHA256").update(input).sign(GITHUB_APP_PRIVATE_KEY, "base64url")
	return `${input}.${signature}`
}

/** Mint one repository's read-only credential, held only by the trusted fetcher. */
export async function mintRepositoryToken(
	installationId: number,
	repositoryId: number,
	githubUserId: number,
): Promise<{ token: string; expiresAt: number }> {
	// require positive installation and repository ids
	if (
		!Number.isSafeInteger(installationId) ||
		!Number.isSafeInteger(repositoryId) ||
		installationId < 1 ||
		repositoryId < 1
	) {
		throw new Error("Invalid repository grant")
	}
	// request a repository token
	const route = `https://api.github.com/app/installations/${installationId}/access_tokens`
	const result = await githubJson(
		route,
		z.object({
			token: z.string().min(1),
			expires_at: z.iso.datetime(),
			repositories: z
				.array(z.object({ id: z.number(), full_name: z.string().regex(/^[\w.-]+\/[\w.-]+$/), private: z.boolean() }))
				.length(1),
		}),
		appJwt(),
		{ repository_ids: [repositoryId], permissions: { contents: "read", metadata: "read" } },
	)
	if (result.repositories[0]?.id !== repositoryId) {
		throw new Error("GitHub returned a different repository grant")
	}
	// An organization can keep the installation after removing a member. Revalidate the person on every token issue.
	const authorized = result.repositories[0]
	if (authorized.private) {
		await verifyCollaborator(authorized.full_name, githubUserId, result.token)
	}
	return { token: result.token, expiresAt: Date.parse(result.expires_at) }
}

/** Fail closed when the configured key belongs to a different App. Do not return the provider response. */
export async function verifyGitHubAppIdentity(): Promise<void> {
	const config = settings()
	const app = await githubJson(
		"https://api.github.com/app",
		z.object({
			id: z.number(),
			slug: z.string(),
			client_id: z.string(),
			permissions: z.record(z.string(), z.string()),
			events: z.array(z.string()),
		}),
		appJwt(),
	)
	// check the app identity
	if (
		String(app.id) !== config.GITHUB_APP_ID ||
		app.slug !== config.GITHUB_APP_SLUG ||
		app.client_id !== config.GITHUB_APP_CLIENT_ID
	) {
		throw new Error("Wrong GitHub App")
	}
	// require read access to contents and metadata and a push event subscription
	if (app.permissions.contents !== "read" || app.permissions.metadata !== "read" || !app.events.includes("push")) {
		throw new Error("Verify GitHub App permissions and push events")
	}
}

export class GitHubAccessRemovedError extends Error {}

// Resolve the current login by the original ID and check the ID again to guard against renamed accounts.
async function verifyCollaborator(fullName: string, githubUserId: number, token: string): Promise<void> {
	const user = await githubJson(
		`https://api.github.com/user/${githubUserId}`,
		z.object({ id: z.number(), login: z.string().min(1) }),
		token,
	)
	const access = await githubJson(
		`https://api.github.com/repos/${fullName}/collaborators/${encodeURIComponent(user.login)}/permission`,
		z.object({ permission: z.string(), user: z.object({ id: z.number() }).nullish() }),
		token,
	)
	// verify the user and access level
	if (
		user.id !== githubUserId ||
		access.user?.id !== githubUserId ||
		!["read", "write", "admin", "maintain", "triage"].includes(access.permission)
	) {
		// report lost access
		throw new GitHubAccessRemovedError("GitHub access unavailable")
	}
}

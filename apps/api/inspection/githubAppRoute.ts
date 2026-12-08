import { createHash } from "node:crypto"
import { db } from "@carlnotes/db"
import { replaceGitHubRepositoryGrants } from "@carlnotes/db/inspectionMetadata"
import { githubRepositoryGrants as grants, githubSetupStates as states } from "@carlnotes/db/schema/inspections"
import {
	GitHubAppConfigurationError,
	githubSetupState,
	githubSetupUrl,
	listAuthorizedRepositories,
	verifyGitHubAppIdentity,
} from "@carlnotes/server/githubApp"
import { isSameSignature } from "@carlnotes/server/hmac"
import { and, eq, gt, isNull, lt } from "drizzle-orm"
import { Hono } from "hono"
import { isAllowed } from "../authorization"
import { type AppContext, type AppEnv, currentSessionId, currentUser } from "../currentUser"
import { githubAppWebhook } from "./githubAppWebhook"

type SetupSession = { userId: string; sessionId: string }
function setupSession(c: AppContext): SetupSession {
	const userId = currentUser(c)
	const sessionId = currentSessionId(c)
	if (!userId || !sessionId) {
		throw new Error("GitHub connection requires sign-in")
	}
	return { userId, sessionId }
}
const lifetimeMs = 10 * 60 * 1000
function digest(value: string): string {
	return createHash("sha256").update(value).digest("hex")
}

// Store only the digest. The next stage gets a distinct signed state and a fresh expiry.
async function beginSetup({ userId, sessionId }: SetupSession, installationId: number | null): Promise<string> {
	const stage = installationId === null ? "install" : "authorize"
	const state = githubSetupState(userId, sessionId, stage)
	const url = githubSetupUrl(state, stage)
	await db.delete(states).where(lt(states.expiresAt, new Date()))
	await db
		.insert(states)
		.values({ ownerId: userId, stateHash: digest(state), installationId, expiresAt: new Date(Date.now() + lifetimeMs) })
	return url
}

// Atomic deletion rejects a second callback even when it races the first one.
async function takeState(
	{ userId, sessionId }: SetupSession,
	state: string,
	stage: "install" | "authorize",
): Promise<{ installationId: number | null } | undefined> {
	const nonce = state.split(".")[0]
	if (
		!nonce ||
		state.length > 128 ||
		!isSameSignature({ signature: state, expectedSignature: githubSetupState(userId, sessionId, stage, nonce) })
	) {
		return
	}
	const [row] = await db
		.delete(states)
		.where(and(eq(states.ownerId, userId), eq(states.stateHash, digest(state)), gt(states.expiresAt, new Date())))
		.returning({ installationId: states.installationId })
	return row
}

// A browser-supplied installation ID is only a hint until GitHub confirms this user's repository access.
async function connectRepositories(
	ownerId: string,
	installationId: number,
	state: string,
	code: string,
): Promise<void> {
	const { githubUserId, authorizedRepositories } = await listAuthorizedRepositories(state, code, installationId)
	await replaceGitHubRepositoryGrants(ownerId, installationId, authorizedRepositories, githubUserId)
}

// All browser endpoints check the current session and plan again. The webhook has its own signature.
export const githubAppRoute = new Hono<AppEnv>()
	.post("/webhooks/github-app", githubAppWebhook)
	.use("/github-app/*", async (c, next) => {
		c.header("Cache-Control", "private, no-store")
		c.header("Referrer-Policy", "no-referrer")
		const ownerId = currentUser(c)
		if (!ownerId || !currentSessionId(c)) {
			return c.json({ error: "Sign in to connect GitHub." }, 401)
		}
		if (!(await isAllowed(ownerId, "inspection:create"))) {
			return c.json({ error: "Inspections require Enterprise." }, 403)
		}
		await next()
	})
	.post("/github-app/connect", async (c) => {
		const session = setupSession(c)
		try {
			await verifyGitHubAppIdentity()
			return c.json({ url: await beginSetup(session, null) })
		} catch {
			return c.json({ error: "GitHub connection is unavailable." }, 503)
		}
	})
	.get("/github-app/setup", async (c) => {
		const session = setupSession(c)
		const { state = "", installation_id } = c.req.query()
		const installationId = Number(installation_id)
		if (!Number.isSafeInteger(installationId) || installationId < 1 || !(await takeState(session, state, "install"))) {
			return c.json({ error: "Restart Connect GitHub from CarlNotes." }, 400)
		}
		return c.redirect(await beginSetup(session, installationId))
	})
	.get("/github-app/callback", async (c) => {
		const session = setupSession(c)
		const { state = "", code } = c.req.query()
		const result = await takeState(session, state, "authorize")
		if (!result?.installationId || !code) {
			return c.json({ error: "Restart Connect GitHub from CarlNotes." }, 400)
		}
		try {
			await connectRepositories(session.userId, result.installationId, state, code)
			return c.redirect("/topics?inspect=connected")
		} catch (error) {
			// Log only the allowlisted configuration code. Reconnecting cannot fix the app's credentials.
			if (error instanceof GitHubAppConfigurationError) {
				console.warn("GitHub App OAuth configuration rejected", error.message)
				return c.json({ error: "CarlNotes can’t connect to GitHub right now. Please try again later." }, 503)
			}
			return c.json({ error: "Could not verify your selected repositories. Reconnect GitHub." }, 403)
		}
	})
	.get("/github-app/repositories", async (c) => {
		const repositories = await db
			.select({ id: grants.id, fullName: grants.fullName, isPrivate: grants.isPrivate })
			.from(grants)
			.where(and(eq(grants.ownerId, setupSession(c).userId), isNull(grants.revokedAt)))
		return c.json({ repositories })
	})

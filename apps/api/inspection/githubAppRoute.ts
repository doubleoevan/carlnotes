import { createHash } from "node:crypto"
import { repositoryPickerQuery } from "@carlnotes/contracts/inspectionRepositories"
import { db } from "@carlnotes/db"
import { replaceGitHubRepositoryGrants } from "@carlnotes/db/inspectionMetadata"
import {
	githubRepositoryGrants as grants,
	githubSetupStates as states,
} from "@carlnotes/db/schema/inspectionRepositories"
import { DASHBOARD_TASK_QUEUE } from "@carlnotes/pipeline/dashboardWorkflowClient"
import { refreshRestoredInspectionTopics } from "@carlnotes/pipeline/restoredInspectionTopics"
import { startWorkflowOnce } from "@carlnotes/pipeline/temporalClient"
import { trackEvent } from "@carlnotes/server/analytics"
import {
	GitHubAppConfigurationError,
	githubSetupState,
	githubSetupUrl,
	listAuthorizedRepositories,
	verifyGitHubAppIdentity,
} from "@carlnotes/server/githubApp"
import { isSameSignature } from "@carlnotes/server/hmac"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { zValidator } from "@hono/zod-validator"
import { and, eq, gt, isNull, lt } from "drizzle-orm"
import { Hono } from "hono"
import { type AppContext, type AppEnv, currentSessionId, currentUser } from "../currentUser"
import { githubAppWebhook } from "./githubAppWebhook"

type SetupSession = { userId: string; sessionId: string }

// require the account and session that started setup
function setupSession(c: AppContext): SetupSession {
	const userId = currentUser(c)
	const sessionId = currentSessionId(c)
	if (!userId || !sessionId) {
		throw new Error("GitHub connection requires sign-in")
	}
	return { userId, sessionId }
}

// limit setup to ten minutes
const lifetimeMs = 10 * 60 * 1000

// hash the state before storing it
function digest(value: string): string {
	return createHash("sha256").update(value).digest("hex")
}

// Store only the digest. The next stage gets a distinct signed state and a fresh expiry.
async function beginSetup({ userId, sessionId }: SetupSession, installationId: number | null): Promise<string> {
	// choose the next GitHub step and bind it to the session
	const stage = installationId === null ? "install" : "authorize"
	const state = githubSetupState(userId, sessionId, stage)
	const url = githubSetupUrl(state, stage)

	// replace expired states with a fresh challenge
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
	// validate the nonce and session signature
	const nonce = state.split(".")[0]
	if (
		!nonce ||
		state.length > 128 ||
		!isSameSignature({ signature: state, expectedSignature: githubSetupState(userId, sessionId, stage, nonce) })
	) {
		return
	}

	// consume the unexpired state once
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
	// Save the verified selection before refreshing any public copies.
	const { githubUserId, authorizedRepositories } = await listAuthorizedRepositories(state, code, installationId)
	const restoredTopics = await replaceGitHubRepositoryGrants(
		ownerId,
		installationId,
		authorizedRepositories,
		githubUserId,
	)

	// Queue one refresh after the grants commit, sending only identifiers and the previous visibility.
	if (!restoredTopics.length) {
		return
	}
	const changes = restoredTopics.map(({ savedTopic, previousTopic }) => ({
		topicId: savedTopic.id,
		ownerId: previousTopic.ownerId,
		teamId: previousTopic.teamId,
		previousVisibility: previousTopic.visibility,
	}))

	// Preserve the redirect and refresh inline if the queue is unavailable.
	try {
		await startWorkflowOnce({
			workflow: "refreshRestoredTopics",
			taskQueue: DASHBOARD_TASK_QUEUE,
			workflowId: `restored-topics-${crypto.randomUUID()}`,
			args: [changes],
		})
	} catch (error) {
		reportErrorName(error, "inspection", { step: "queueRestoredTopics" })
		await refreshRestoredInspectionTopics(changes)
	}
}

// A signed-in owner can connect GitHub before choosing a plan. The webhook has its own signature.
export const githubAppRoute = new Hono<AppEnv>()
	.post("/webhooks/github-app", githubAppWebhook)
	.use("/github-app/*", async (c, next) => {
		// keep connection details out of caches and referrers
		c.header("Cache-Control", "private, no-store")
		c.header("Referrer-Policy", "no-referrer")

		// require an active session for setup and repository reads
		const ownerId = currentUser(c)
		if (!ownerId || !currentSessionId(c)) {
			return c.json({ error: "Sign in to connect GitHub." }, 401)
		}
		await next()
	})

	// verify the app before sending the user to GitHub
	.post("/github-app/connect", async (c) => {
		const session = setupSession(c)
		try {
			// verify the configured identity before creating installation state
			await verifyGitHubAppIdentity()
			return c.json({ url: await beginSetup(session, null) })
		} catch {
			return c.json({ error: "GitHub connection is unavailable." }, 503)
		}
	})

	// match the installation to its setup request
	.get("/github-app/setup", async (setupRequestContext) => {
		const session = setupSession(setupRequestContext)
		const { state: installationState = "", installation_id } = setupRequestContext.req.query()
		const installationId = Number(installation_id)
		// verify the installation and consume its setup state once
		if (
			!Number.isSafeInteger(installationId) ||
			installationId < 1 ||
			!(await takeState(session, installationState, "install"))
		) {
			return setupRequestContext.json({ error: "Restart Connect GitHub from CarlNotes." }, 400)
		}

		// start authorization before counting a completed installation
		const authorizationUrl = await beginSetup(session, installationId)
		trackEvent("github_app_setup_completed", session.userId, { entryPoint: "api" })
		return setupRequestContext.redirect(authorizationUrl)
	})

	// verify the authorization response against the original session
	.get("/github-app/callback", async (c) => {
		const session = setupSession(c)
		const { state = "", code } = c.req.query()
		const result = await takeState(session, state, "authorize")
		if (!result?.installationId || !code) {
			return c.json({ error: "Restart Connect GitHub from CarlNotes." }, 400)
		}

		// record a connection after saving the repository grants
		try {
			await connectRepositories(session.userId, result.installationId, state, code)
			trackEvent("github_app_connected", session.userId, { entryPoint: "api" })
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

	// list only this account’s active grants
	.get("/github-app/repositories", zValidator("query", repositoryPickerQuery), async (context) => {
		// Page over the owner's unique GitHub IDs, leaving encrypted names out of the cursor.
		const { cursor } = context.req.valid("query")
		const pageSize = 100
		const grantRows = await db
			.select({
				id: grants.id,
				fullName: grants.fullName,
				isPrivate: grants.isPrivate,
				githubRepositoryId: grants.githubRepositoryId,
			})
			.from(grants)
			.where(
				and(
					eq(grants.ownerId, setupSession(context).userId),
					isNull(grants.revokedAt),
					cursor ? gt(grants.githubRepositoryId, Number(cursor)) : undefined,
				),
			)
			.orderBy(grants.githubRepositoryId)
			.limit(pageSize + 1)

		// Keep the GitHub ID out of each displayed option.
		const repositories = grantRows
			.slice(0, pageSize)
			.map(({ id, fullName, isPrivate }) => ({ id, fullName, isPrivate }))
		const lastGrant = grantRows[pageSize - 1]
		const nextCursor = grantRows.length > pageSize && lastGrant ? String(lastGrant.githubRepositoryId) : null
		return context.json({ repositories, nextCursor })
	})

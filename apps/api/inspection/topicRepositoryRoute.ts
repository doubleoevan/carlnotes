// an editor's routes for an inspection Topic's Topic Repository: the picker's read of its modules, the save of its
// module paths, and Check again, which clears a pause that no longer holds. each reads GitHub, so each counts against
// the tool callers' limit

import {
	type TopicRepositoryCheckResponse,
	type TopicRepositoryModulePathsResponse,
	type TopicRepositoryModulesRefusalResponse,
	type TopicRepositoryModulesResponse,
	topicRepositoryModulePathsPayload,
} from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { topicRepositories } from "@carlnotes/db/schema/inspections"
import { createGitHubRepositoryReader } from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import { checkTopicRepositoryPause } from "@carlnotes/pipeline/inspections/topicRepositoryPause"
import { reportError } from "@carlnotes/server/monitoring"
import { zValidator } from "@hono/zod-validator"
import { eq } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { isAllowed } from "../authorization"
import { type AppEnv, currentUser } from "../currentUser"
import { toolCallerRateLimiter } from "../rateLimit"
import { loadViewableTopic } from "../topic/accessibleFindings"
import {
	type PickedTopicRepository,
	readTopicRepositoryModules,
	saveTopicRepositoryModulePaths,
	type TopicRepositoryModulesRefused,
} from "./topicRepositoryModules"

// what a read returns if GitHub fails for a reason other than the repository
const GITHUB_UNAVAILABLE_ERROR = "GitHub is temporarily unavailable, try again in a minute"

// the routes, each behind `topic:edit`
export const topicRepositoryRoute = new Hono<AppEnv>()
	.get("/topics/:id/repository/modules", toolCallerRateLimiter, async (context) => {
		// the editor's Topic Repository, or the response that turns the request away
		const editable = await loadEditableTopicRepository(context)
		if (editable instanceof Response) {
			return editable
		}

		// the modules at the default branch's commit, or the refusal
		const modulesResult = await readGitHub(context, editable.topicId, () =>
			readTopicRepositoryModules(editable, createGitHubRepositoryReader()),
		)
		if (modulesResult instanceof Response) {
			return modulesResult
		}

		// a refusal, then the picker's modules
		if (modulesResult.status === "refused") {
			return toModulesRefusalResponse(context, modulesResult)
		}
		const { modules, modulePaths, inspectableBytes, succeededInspectionCosts } = modulesResult
		const modulesResponse: TopicRepositoryModulesResponse = {
			modules,
			modulePaths,
			inspectableBytes,
			succeededInspectionCosts,
		}
		return context.json(modulesResponse)
	})
	.put(
		"/topics/:id/repository/module-paths",
		toolCallerRateLimiter,
		zValidator("json", topicRepositoryModulePathsPayload),
		async (context) => {
			// the editor's Topic Repository, or the response that turns the request away
			const editable = await loadEditableTopicRepository(context)
			if (editable instanceof Response) {
				return editable
			}

			// the save, or the refusal
			const { modulePaths: requestedModulePaths } = context.req.valid("json")
			const saveResult = await readGitHub(context, editable.topicId, () =>
				saveTopicRepositoryModulePaths(editable, requestedModulePaths, createGitHubRepositoryReader()),
			)
			if (saveResult instanceof Response) {
				return saveResult
			}

			// a refusal, then the saved pick
			if (saveResult.status === "refused") {
				return toModulesRefusalResponse(context, saveResult)
			}
			const { modulePaths, inspectableBytes, pauseReason } = saveResult
			const savedResponse: TopicRepositoryModulePathsResponse = { modulePaths, inspectableBytes, pauseReason }
			return context.json(savedResponse)
		},
	)
	.post("/topics/:id/repository/check", toolCallerRateLimiter, async (context) => {
		// the editor's Topic Repository, or the response that turns the request away
		const editable = await loadEditableTopicRepository(context)
		if (editable instanceof Response) {
			return editable
		}

		// the check, which clears a pause that no longer holds
		const { topicId } = editable
		const pauseReason = await readGitHub(context, topicId, () =>
			checkTopicRepositoryPause({ topicId, reader: createGitHubRepositoryReader() }),
		)
		if (pauseReason instanceof Response) {
			return pauseReason
		}
		const checkResponse: TopicRepositoryCheckResponse = { pauseReason }
		return context.json(checkResponse)
	})

/**
 * Returns the Topic Repository of the request's Topic if the signed-in user may edit the Topic, or the response that
 * turns the request away: unauthorized for a signed-out visitor, not found for a Topic they may not view or one with
 * no Topic Repository, and forbidden for one they may view and not edit.
 */
async function loadEditableTopicRepository(context: Context<AppEnv>): Promise<PickedTopicRepository | Response> {
	// reject a signed-out visitor
	const userId = currentUser(context)
	if (!userId) {
		return context.json({ error: "unauthorized" }, 401)
	}

	// the Topic the user may view, and its Topic Repository
	const topicId = context.req.param("id") ?? ""
	const topic = await loadViewableTopic(userId, topicId)
	const [topicRepository] = topic
		? await db
				.select({
					topicId: topicRepositories.topicId,
					githubRepositoryId: topicRepositories.githubRepositoryId,
					modulePaths: topicRepositories.modulePaths,
					pauseReason: topicRepositories.pauseReason,
				})
				.from(topicRepositories)
				.where(eq(topicRepositories.topicId, topicId))
		: []

	// a Topic the user may not view, or one that is no inspection Topic, then the edit gate
	if (!topic || !topicRepository) {
		return context.json({ error: "not found" }, 404)
	}
	return (await isAllowed(userId, "topic:edit", topic)) ? topicRepository : context.json({ error: "forbidden" }, 403)
}

/**
 * Runs a read of GitHub, and returns a 503 with the failure reported if GitHub fails for a reason other than the
 * repository, which the read itself answers with a refusal.
 */
async function readGitHub<Result>(
	context: Context<AppEnv>,
	topicId: string,
	read: () => Promise<Result>,
): Promise<Result | Response> {
	try {
		return await read()
	} catch (error) {
		reportError(error, "inspection", { topicId })
		return context.json({ error: GITHUB_UNAVAILABLE_ERROR }, 503)
	}
}

/**
 * Returns a refused read or save of the modules: a repository that reads as archived or unavailable is a conflict,
 * and a path that is no module or a pick over the limit is unprocessable.
 */
function toModulesRefusalResponse(context: Context<AppEnv>, refused: TopicRepositoryModulesRefused): Response {
	const { refusal, modules, inspectableBytes } = refused
	const refusalResponse: TopicRepositoryModulesRefusalResponse = { refusal, modules, inspectableBytes }
	const isRepositoryRefusal = refusal === "archived" || refusal === "unavailable"
	return context.json(refusalResponse, isRepositoryRefusal ? 409 : 422)
}

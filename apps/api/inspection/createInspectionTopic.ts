import { toInspectionStartCents } from "@carlnotes/contracts/inspections"
import { inspectionOwnerFrequency } from "@carlnotes/contracts/plans"
import { loadUserAccess } from "@carlnotes/db/authorization"
import { canFundFreePublicInspection } from "@carlnotes/db/dailySpendCutoffs"
import { protectedModules, protectedRepository } from "@carlnotes/db/inspectionMetadata"
// Preview and confirmation check the same repository, allowance and estimate. A confirmed creation or conversion
// writes the Topic and the running Inspection together before starting the workflow.

import {
	type CheckedInspectionTopic,
	checkInspectionTopic,
	type InspectionCreateRefused,
	type InspectionCreateUnavailable,
	type InspectionTopicRequest,
	loadRepositoryRefusal,
} from "./checkInspectionTopic"

export type { InspectionCreateRefusalKind, InspectionCreateRefused } from "./checkInspectionTopic"

import type { DayOfWeek, InspectionKind, Visibility, WeekOfMonth } from "@carlnotes/contracts/enums"
import { INSPECTION_KIND_NAMES, type InspectionPreviewResponse } from "@carlnotes/contracts/inspections"
import { TOPIC_PROMPT_CHARS } from "@carlnotes/contracts/topics"
import { type DbTransaction, db, isUniqueViolation } from "@carlnotes/db"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { addViewer } from "@carlnotes/db/viewerCounts"
import { topicImageModel } from "@carlnotes/models/topicImageModel"
import { reserveAndStartInspection } from "@carlnotes/pipeline/inspections/dispatchInspection"
import type { RepositoryMetadata } from "@carlnotes/pipeline/inspections/repositoryReader"
import { insertRunningInspection } from "@carlnotes/pipeline/inspections/startInspection"
import { startTopicImageRender } from "@carlnotes/pipeline/topicImages/topicImageRenders"
import { trackEvent } from "@carlnotes/server/analytics"
import { reportError } from "@carlnotes/server/monitoring"
import { toUserViewerElement } from "@carlnotes/server/viewerElements"
import { and, eq, isNull, notExists } from "drizzle-orm"
import { topicsRemaining } from "../authorization"
import { savePromptVersion } from "../topic/promptVersions"
import { attachDraftTeam } from "../topic/saveHelpers"
import { type ObjectionableRejection, type TermsOutdatedRejection, toTopicSaveRejection } from "../topic/saveTopicGate"
import { toInspectionTopicName } from "./inspectionTopicNames"

// a create's request: the preview's, the Topic's title and tags, its visibility, the UTC time, weekday, and week of the
// month of its scheduled Inspections, and the Team to add it to
type InspectionCreateRequest = InspectionTopicRequest &
	Partial<InspectionTopicSchedule> & {
		conversionTopicId?: string
		confirmedPreview?: { estimateCents: number; githubRepositoryId: number; commitSha?: string }
		expectedCommitSha?: string
		expectedEstimateCents?: number
		name?: string
		tags?: string[]
		visibility?: Visibility
		teamId?: string
	}

// the UTC time, as HH:MM, the weekday, and the week of the month of an inspection Topic's scheduled Inspections
type InspectionTopicSchedule = {
	scheduledTime: string
	scheduledDayOfWeek: DayOfWeek
	scheduledWeekOfMonth: WeekOfMonth
}

// a preview's result
export type InspectionPreviewResult =
	| { status: "previewed"; githubRepositoryId: number; inspectionPreview: InspectionPreviewResponse }
	| InspectionCreateRefused
	| InspectionCreateUnavailable

// a create's result
export type InspectionCreateResult =
	| { status: "created"; topicId: string; inspectionId: string; isStarted: boolean }
	| InspectionCreateRefused
	| InspectionCreateUnavailable
	| ObjectionableRejection
	| TermsOutdatedRejection

/**
 * Previews an inspection Topic: the repository, its modules with their sizes, the measured size of what is picked,
 * and the estimate of that size. It writes, reserves, and charges nothing.
 */
export async function previewInspectionTopic(request: InspectionTopicRequest): Promise<InspectionPreviewResult> {
	// every refusal the create asks
	const checked = await checkInspectionTopic(request)
	if (checked.status !== "checked") {
		return checked
	}

	// the preview, with the new Topic's default title
	const { repository, modules, inspectableBytes, estimateCents } = checked
	const { githubOwner, githubName } = repository
	const topicName = toInspectionTopicName(repository, request.inspectionKind)
	const { plan } = await loadUserAccess(request.userId)
	const frequency = inspectionOwnerFrequency(
		plan,
		request.inspectionKind,
		!!request.githubGrantId,
		checked.usesFreePublicInspectionAllowance,
	)
	return {
		status: "previewed",
		githubRepositoryId: repository.githubRepositoryId,
		inspectionPreview: {
			conversionTopicId: checked.conversionTopicId,
			...(checked.usesFreePublicInspectionAllowance ? { usesFreePublicInspectionAllowance: true } : {}),
			...(repository.visibility !== "public" ? { isPrivateRepository: true } : {}),
			commitSha: checked.commitSha,
			frequency,
			githubOwner,
			githubName,
			topicName,
			modules,
			inspectableBytes,
			estimateCents,
		},
	}
}

// A change in price or checked-out code requires another preview before any write.
function matchesInspectionEstimate(request: InspectionCreateRequest, checked: CheckedInspectionTopic): boolean {
	const { confirmedPreview, expectedCommitSha, expectedEstimateCents } = request
	const { commitSha, estimateCents, repository } = checked
	return (
		(expectedCommitSha === undefined || expectedCommitSha === commitSha) &&
		(expectedEstimateCents === undefined || expectedEstimateCents === estimateCents) &&
		(confirmedPreview?.commitSha === undefined || confirmedPreview.commitSha === commitSha) &&
		(!confirmedPreview ||
			(confirmedPreview.estimateCents === estimateCents &&
				confirmedPreview.githubRepositoryId === repository.githubRepositoryId))
	)
}

/**
 * Creates an inspection Topic, private unless the request names a visibility, with its Inspection Repository and its first
 * Inspection, then reserves the Inspection's spend and starts its workflow.
 */
export async function createInspectionTopic(request: InspectionCreateRequest): Promise<InspectionCreateResult> {
	// every refusal the preview asks
	const checked = await checkInspectionTopic(request)
	if (checked.status !== "checked") {
		return checked
	}

	if (request.conversionTopicId !== checked.conversionTopicId || !matchesInspectionEstimate(request, checked)) {
		return { status: "unavailable" }
	}

	// the title asked or the default title, the tags, and the code-written prompt pass the save checks every Topic's
	// name, prompt, and tags pass
	const { userId, inspectionKind, tags = [] } = request
	const { name, prompt, visibility } = inspectionTopicFields(request, checked)
	const saveRejection = await toTopicSaveRejection({ name, prompt, tags, visibility, subjectId: userId, userId })
	if (saveRejection) {
		return saveRejection
	}

	// A conversion reuses the Topic. The transaction rechecks duplicates before creating a new one.
	const topicId = checked.conversionTopicId ?? crypto.randomUUID()
	let written: InspectionCreateRefused | { inspectionId: string }
	try {
		written = await db.transaction((transaction) =>
			writeInspectionTopic({
				...checked,
				userId,
				inspectionKind,
				teamId: request.teamId,
				topicId,
				name,
				tags,
				prompt,
				visibility,
				schedule: {
					scheduledTime: request.scheduledTime,
					scheduledDayOfWeek: request.scheduledDayOfWeek,
					scheduledWeekOfMonth: request.scheduledWeekOfMonth,
				},
				handle: transaction,
			}),
		)
	} catch (error) {
		if (isUniqueViolation(error)) {
			return { status: "refused", refusal: "duplicate" }
		}
		throw error
	}

	// a limit that another create took since the check
	if ("status" in written) {
		return written
	}

	// the reservation and the workflow, then the topic image, the first viewer, and the event
	const { inspectionId } = written
	const startResult = await reserveAndStartInspection({
		inspectionId,
		topicId,
		ownerId: userId,
		inspectionKind,
		estimateCents: checked.estimateCents,
		...(checked.usesFreePublicInspectionAllowance ? { usesFreePublicInspectionAllowance: true } : {}),
	})
	if (startResult.status === "unavailable") {
		console.error(`could not start inspection for topic ${topicId}`)
	}
	if (!checked.usesFreePublicInspectionAllowance && !checked.conversionTopicId) {
		startInspectionTopicExtras({ topicId, userId, inspectionKind })
	}
	return {
		status: "created",
		topicId,
		inspectionId,
		isStarted: startResult.status === "started" || startResult.status === "underWay",
	}
}

// the checked request and what the create writes with it, in the create's transaction
type WriteInspectionTopicOptions = Omit<CheckedInspectionTopic, "status"> & {
	userId: string
	inspectionKind: InspectionKind
	teamId: string | undefined

	// the new Topic's fields, its schedule's fields the request named, and the transaction that writes them
	topicId: string
	name: string
	tags: string[]
	prompt: string
	visibility: Visibility
	schedule: Partial<InspectionTopicSchedule>
	handle: DbTransaction
}

/**
 * Writes the Topic, its prompt version, the owner's subscription, its Inspection Repository, its first Inspection's running
 * row, and its Team, after the user-row lock and the limits again, because another create may have taken the last
 * slot since the check.
 */
async function writeInspectionTopic(
	options: WriteInspectionTopicOptions,
): Promise<InspectionCreateRefused | { inspectionId: string }> {
	// the lock every Topic create takes, then the topic limit, the repository limit, and a duplicate under it
	const { userId, inspectionKind, repository, topicId, name, tags, prompt, visibility, schedule, modulePaths, handle } =
		options
	await handle.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("no key update")
	if (!options.usesFreePublicInspectionAllowance && (await topicsRemaining(userId, handle)) <= 0) {
		return { status: "refused", refusal: "overTopicLimit" }
	}
	const limitRefusal = await loadRepositoryRefusal({
		userId,
		repository,
		inspectionKind,
		handle,
		usesFreePublicInspectionAllowance: options.usesFreePublicInspectionAllowance,
		conversionTopicId: options.conversionTopicId,
	})

	// the Topic is not written past a refusal
	if (limitRefusal) {
		return limitRefusal
	}

	// the Topic, private unless asked, with its tags, its podcast on, no Sources, no Scan, and the schedule asked or the
	// column's default, and its first prompt version
	if (
		options.usesFreePublicInspectionAllowance &&
		!(await canFundFreePublicInspection(toInspectionStartCents(inspectionKind, options.estimateCents), handle))
	) {
		return { status: "refused", refusal: "paused", pauseReason: "daily" }
	}
	if (options.conversionTopicId) {
		return convertFreeTopic(options)
	}
	const { scheduledTime, scheduledDayOfWeek } = schedule
	await handle.insert(topics).values({
		id: topicId,
		ownerId: userId,
		name,
		tags,
		prompt,
		visibility,
		isPodcastEnabled: true,
		inspectionKind,
		...(scheduledTime ? { scheduledTime } : {}),
		...(scheduledDayOfWeek ? { scheduledDayOfWeek } : {}),
	})
	await savePromptVersion(handle, { topicId, prompt, userId, origin: "editor" })

	// the owner's subscription, and the Inspection Repository with the measured size of what is picked and its workspace count
	await handle.insert(subscriptions).values({ topicId, subscriberUserId: userId })
	const { githubRepositoryId, githubOwner, githubName, defaultBranch, visibility: repositoryVisibility } = repository
	await handle.insert(inspectionRepositories).values({
		topicId,
		ownerId: userId,
		inspectionKind,
		githubRepositoryId,
		githubGrantId: options.githubGrantId,
		usesFreePublicInspectionAllowance: options.usesFreePublicInspectionAllowance,
		...protectedRepository({ githubOwner, githubName, defaultBranch }, repositoryVisibility),
		repositoryVisibility,
		...protectedModules(modulePaths, repositoryVisibility),
		inspectableBytes: options.inspectableBytes,
		moduleCount: options.modules.length,
		...(schedule.scheduledWeekOfMonth ? { scheduledWeekOfMonth: schedule.scheduledWeekOfMonth } : {}),
	})

	// the first Inspection's running row, and the Team the Topic joins, if any
	const inspectionId = await insertInspectionForCreationOrConversion(options)
	if (options.teamId) {
		await attachDraftTeam(handle, userId, options.teamId, topicId)
	}
	return { inspectionId }
}

/**
 * Returns an inspection Topic's prompt, written by code from the repository's name, the inspection kind, and the
 * repository's description, if it has one. It is never empty.
 */
function toInspectionTopicPrompt(repository: RepositoryMetadata, inspectionKind: InspectionKind): string {
	// the repository and the kind, then its description
	const kindName = INSPECTION_KIND_NAMES[inspectionKind]
	const repositoryLine = `A ${kindName} inspection of the GitHub repository ${repository.githubOwner}/${repository.githubName}.`
	const description = repository.description?.trim()
	const promptText = description
		? `${repositoryLine} The repository describes itself as: ${description}`
		: repositoryLine
	return promptText.slice(0, TOPIC_PROMPT_CHARS)
}

// the new inspection Topic, its owner, and its inspection kind
type InspectionTopicExtrasOptions = { topicId: string; userId: string; inspectionKind: InspectionKind }

/**
 * Starts the new inspection Topic's image render on the owner's budget, counts the owner as its first viewer, and
 * tracks the create, none of them delaying the response.
 */
function startInspectionTopicExtras({ topicId, userId, inspectionKind }: InspectionTopicExtrasOptions): void {
	// the topic image, which the drawn covers show until it lands
	startTopicImageRender({ topicId, userId, kind: "create", model: topicImageModel() }).catch((error) => {
		console.error(`could not start the image render for topic ${topicId}`, error)
		reportError(error, "topic-image", { topicId, userId })
	})

	// the first viewer and the event
	void addViewer({ kind: "topic", id: topicId }, toUserViewerElement(userId))
	trackEvent("topic_created", userId, { topicId, inspectionKind })
}

// Keep private repository names out of public-facing defaults and generated artwork.
function inspectionTopicFields(
	request: InspectionCreateRequest,
	checked: CheckedInspectionTopic,
): { name: string; prompt: string; visibility: Visibility } {
	const { inspectionKind } = request
	const isPrivate = checked.repository.visibility !== "public"
	const visibility = isPrivate ? "private" : (request.visibility ?? "private")
	const { repository } = checked
	// Keep the generated private name out of plaintext metadata and image prompts.
	const defaultName = toInspectionTopicName(repository, inspectionKind)
	const name =
		isPrivate && (!request.name || request.name === defaultName)
			? `${INSPECTION_KIND_NAMES[inspectionKind]} inspection`
			: (request.name ?? defaultName)
	const prompt = isPrivate
		? `Inspect the selected private repository for ${inspectionKind} issues.`
		: toInspectionTopicPrompt(repository, inspectionKind)
	return { name, prompt, visibility }
}

// Conversion keeps the Topic, access, history, weekday and time. The paid plan sets the frequency.
async function convertFreeTopic(
	options: WriteInspectionTopicOptions,
): Promise<InspectionCreateRefused | { inspectionId: string }> {
	const { handle, userId, topicId, repository } = options
	const runningInspectionQuery = handle
		.select({ id: inspections.id })
		.from(inspections)
		.where(and(eq(inspections.topicId, topicId), eq(inspections.status, "running")))
	const [convertedRepository] = await handle
		.update(inspectionRepositories)
		.set({
			usesFreePublicInspectionAllowance: false,
			modulePaths: options.modulePaths,
			inspectableBytes: options.inspectableBytes,
			moduleCount: options.modules.length,
		})
		.where(
			and(
				eq(inspectionRepositories.topicId, topicId),
				eq(inspectionRepositories.ownerId, userId),
				eq(inspectionRepositories.githubRepositoryId, repository.githubRepositoryId),
				eq(inspectionRepositories.inspectionKind, "quality"),
				eq(inspectionRepositories.usesFreePublicInspectionAllowance, true),
				isNull(inspectionRepositories.pausedAt),
				notExists(runningInspectionQuery),
			),
		)
		.returning({ topicId: inspectionRepositories.topicId })
	if (!convertedRepository) {
		return { status: "refused", refusal: "paused" }
	}
	return { inspectionId: await insertInspectionForCreationOrConversion(options) }
}

async function insertInspectionForCreationOrConversion(options: WriteInspectionTopicOptions): Promise<string> {
	const {
		handle,
		userId,
		topicId,
		inspectionKind,
		modulePaths,
		repository: { githubOwner, visibility: repositoryVisibility },
	} = options
	const { inspectionId } = await insertRunningInspection(
		{
			topicId,
			ownerId: userId,
			inspectionKind,
			trigger: "creation",
			usesFreePublicInspectionAllowance: options.usesFreePublicInspectionAllowance,
			readReasons: ["first"],
			confirmedCommitSha: options.commitSha,
			readEstimateCents: options.estimateCents,
			changedBytes: options.inspectableBytes,
			selectionBytes: options.inspectableBytes,
			startedByUserId: userId,
			repositoryVisibility,
			githubOwner,
			modulePaths,
		},
		handle,
	)
	return inspectionId
}

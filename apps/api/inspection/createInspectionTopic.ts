// the create of an inspection Topic and its preview. both ask the same refusals in the same order: the plan, the url,
// the topic limit, the repository's read, the repository limit, a duplicate, the measured size, and every refusal of
// the first Inspection's start. the preview writes nothing, and the create writes the Topic, its Topic Repository, and
// its first Inspection together or nothing, then reserves the Inspection's spend and starts its workflow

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
import { TOPIC_NAME_CHARS, TOPIC_PROMPT_CHARS } from "@carlnotes/contracts/topics"
import { type DbTransaction, db, isUniqueViolation } from "@carlnotes/db"
import { topicRepositories } from "@carlnotes/db/schema/inspections"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { addViewer } from "@carlnotes/db/viewerCounts"
import { topicImageModel } from "@carlnotes/models/topicImageModel"
import type { RepositoryMetadata } from "@carlnotes/pipeline/inspections/repositoryReader"
import { insertRunningInspection, reserveAndStartInspection } from "@carlnotes/pipeline/inspections/startInspection"
import { startTopicImageRender } from "@carlnotes/pipeline/topicImages/topicImageRenders"
import { trackEvent } from "@carlnotes/server/analytics"
import { reportError } from "@carlnotes/server/monitoring"
import { toUserViewerElement } from "@carlnotes/server/viewerElements"
import { eq } from "drizzle-orm"
import { topicsRemaining } from "../authorization"
import { savePromptVersion } from "../topic/promptVersions"
import { attachDraftTeam } from "../topic/saveHelpers"
import { type ObjectionableRejection, type TermsOutdatedRejection, toTopicSaveRejection } from "../topic/saveTopicGate"

// a create's request: the preview's, the Topic's title and tags, its visibility, the UTC time, weekday, and week of the
// month of its scheduled Inspections, and the Team to add it to
type InspectionCreateRequest = InspectionTopicRequest &
	Partial<InspectionTopicSchedule> & {
		confirmedPreview?: { estimateCents: number; githubRepositoryId: number }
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
	return {
		status: "previewed",
		githubRepositoryId: repository.githubRepositoryId,
		inspectionPreview: { githubOwner, githubName, topicName, modules, inspectableBytes, estimateCents },
	}
}

/**
 * Creates an inspection Topic, private unless the request names a visibility, with its Topic Repository and its first
 * Inspection, then reserves the Inspection's spend and starts its workflow.
 */
export async function createInspectionTopic(request: InspectionCreateRequest): Promise<InspectionCreateResult> {
	// every refusal the preview asks
	const checked = await checkInspectionTopic(request)
	if (checked.status !== "checked") {
		return checked
	}

	// GitHub may have changed again since the caller verified the signed preview.
	const { confirmedPreview } = request
	if (
		confirmedPreview &&
		(checked.estimateCents !== confirmedPreview.estimateCents ||
			checked.repository.githubRepositoryId !== confirmedPreview.githubRepositoryId)
	) {
		return { status: "unavailable" }
	}

	// the title asked or the default title, the tags, and the code-written prompt pass the save checks every Topic's
	// name, prompt, and tags pass
	const { userId, inspectionKind, visibility = "private", tags = [] } = request
	const { repository } = checked
	const name = request.name ?? toInspectionTopicName(repository, inspectionKind)
	const prompt = toInspectionTopicPrompt(repository, inspectionKind)
	const saveRejection = await toTopicSaveRejection({ name, prompt, tags, visibility, subjectId: userId, userId })
	if (saveRejection) {
		return saveRejection
	}

	// the Topic, its Topic Repository, and its first Inspection, where a duplicate that raced past the check is refused
	const topicId = crypto.randomUUID()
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
	})
	if (startResult.status === "unavailable") {
		console.error(`could not start the first Inspection of topic ${topicId}`)
	}
	startInspectionTopicExtras({ topicId, userId, inspectionKind })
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
 * Writes the Topic, its prompt version, the owner's subscription, its Topic Repository, its first Inspection's running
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
	if ((await topicsRemaining(userId, handle)) <= 0) {
		return { status: "refused", refusal: "overTopicLimit" }
	}
	const limitRefusal = await loadRepositoryRefusal({ userId, repository, inspectionKind, handle })

	// the Topic is not written past a refusal
	if (limitRefusal) {
		return limitRefusal
	}

	// the Topic, private unless asked, with its tags, its podcast on, no Sources, no Scan, and the schedule asked or the
	// column's default, and its first prompt version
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

	// the owner's subscription, and the Topic Repository with the measured size of what is picked and its workspace count
	await handle.insert(subscriptions).values({ topicId, subscriberUserId: userId })
	const { githubRepositoryId, githubOwner, githubName, defaultBranch, visibility: repositoryVisibility } = repository
	await handle.insert(topicRepositories).values({
		topicId,
		ownerId: userId,
		inspectionKind,
		githubRepositoryId,
		githubOwner,
		githubName,
		defaultBranch,
		repositoryVisibility,
		modulePaths,
		inspectableBytes: options.inspectableBytes,
		moduleCount: options.modules.length,
		...(schedule.scheduledWeekOfMonth ? { scheduledWeekOfMonth: schedule.scheduledWeekOfMonth } : {}),
	})

	// the first Inspection's running row, and the Team the Topic joins, if any
	const { inspectionId } = await insertRunningInspection(
		{
			topicId,
			ownerId: userId,
			inspectionKind,
			trigger: "creation",
			startedByUserId: userId,
			repositoryVisibility,
			githubOwner,
			modulePaths,
		},
		handle,
	)
	if (options.teamId) {
		await attachDraftTeam(handle, userId, options.teamId, topicId)
	}
	return { inspectionId }
}

/**
 * Returns an inspection Topic's default name: the repository's name on GitHub with its dashes, underscores, and dots as
 * spaces and each word capitalized, or the name as it is if it has no words, then the inspection kind's name, as
 * "Bean Market Performance" for bean-market. A long repository name is cut so the kind's name always fits.
 */
function toInspectionTopicName(
	repository: Pick<RepositoryMetadata, "githubName">,
	inspectionKind: InspectionKind,
): string {
	const words = repository.githubName.split(/[-_.]+/).filter(Boolean)
	const name = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ") || repository.githubName
	const kindName = INSPECTION_KIND_NAMES[inspectionKind]
	return `${name.slice(0, TOPIC_NAME_CHARS - kindName.length - 1).trim()} ${kindName}`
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

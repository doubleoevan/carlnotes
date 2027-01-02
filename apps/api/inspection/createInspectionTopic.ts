import { inspectionEstimateRange } from "@carlnotes/contracts/inspectionEstimates"
import {
	canScheduleWeeklyInspections,
	type InspectionPayer,
	inspectionOwnerFrequency,
} from "@carlnotes/contracts/plans"
import { loadUserAccess } from "@carlnotes/db/authorization"
import { loadInspectionBillingPin } from "@carlnotes/db/inspectionBillingPin"
import { protectedModules, protectedRepository } from "@carlnotes/db/inspectionMetadata"
import { resolveScheduledInspectionFrequency } from "@carlnotes/db/inspectionPlan"
// The signed-in dialog can estimate a repository before upgrade. The MCP tool and every creation require plan access.
import {
	type CheckedInspectionTopic,
	checkInspectionTopic,
	type InspectionCreateRefused,
	type InspectionCreateUnavailable,
	type InspectionTopicRequest,
} from "./checkInspectionTopic"
import { loadRemainingInspectionBudgetCents, toInspectionBudgetOverage } from "./inspectionBudget"
import { loadRepositoryRefusal } from "./inspectionRepositoryChecks"

export type { InspectionCreateRefusalKind, InspectionCreateRefused } from "./checkInspectionTopic"

import type { InspectionKind, Visibility } from "@carlnotes/contracts/enums"
import type { InspectionSchedule } from "@carlnotes/contracts/inspectionSchedule"
import {
	INSPECTION_KIND_NAMES,
	type InspectionPreviewResponse,
	toInspectionVisibility,
} from "@carlnotes/contracts/inspections"
import { TOPIC_PROMPT_CHARS, toInspectionTopicName } from "@carlnotes/contracts/topics"
import { type DbTransaction, db, isUniqueViolation } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { addViewer } from "@carlnotes/db/viewerCounts"
import { topicImageModel } from "@carlnotes/models/topicImageModel"
import { reserveAndStartInspection } from "@carlnotes/pipeline/inspections/dispatchInspection"
import type { RepositoryMetadata } from "@carlnotes/pipeline/inspections/repositoryReader"
import { insertRunningInspection } from "@carlnotes/pipeline/inspections/startInspection"
import { startTopicImageRender } from "@carlnotes/pipeline/topicImages/topicImageRenders"
import { trackEvent } from "@carlnotes/server/analytics"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { reportError } from "@carlnotes/server/monitoring"
import { toUserViewerElement } from "@carlnotes/server/viewerElements"
import { eq } from "drizzle-orm"
import { topicsRemaining } from "../authorization"
import { savePromptVersion } from "../topic/promptVersions"
import { attachDraftTeam } from "../topic/saveHelpers"
import { type ObjectionableRejection, type TermsOutdatedRejection, toTopicSaveRejection } from "../topic/saveTopicGate"

// a create's request: the preview's, the Topic's title and tags, its visibility, the time, weekday, week of the month,
// and time zone of its scheduled Inspections, and the Team to add it to
type InspectionCreateRequest = InspectionTopicRequest &
	Partial<InspectionSchedule> & {
		// the confirmed preview, and the payer, commit, and estimate the owner expects
		confirmedPreview?: {
			estimateCents: number
			githubRepositoryId: number
			commitSha?: string
			inspectableBytes?: number
			omittedFileCount?: number
		}
		expectedInspectionPayer?: InspectionPayer
		expectedCommitSha?: string
		expectedEstimateCents?: number
		// the Topic's name, tags, visibility, and Team
		name?: string
		tags?: string[]
		visibility?: Visibility
		teamId?: string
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
export async function previewInspectionTopic(
	request: InspectionTopicRequest,
	source: "dialog" | "tool" = "tool",
): Promise<InspectionPreviewResult> {
	// A preview reads the selected repository without reserving work.
	const checked = await checkInspectionTopic(request, source)
	if (checked.status !== "checked") {
		return checked
	}

	// the preview, with the new Topic's default title
	const { repository, modules, inspectableBytes, estimateCents } = checked
	const remainingBudgetCents = await loadRemainingInspectionBudgetCents(
		request.userId,
		request.userId,
		checked.inspectionPayer,
	)
	const { githubOwner, githubName } = repository
	const topicName = toInspectionTopicName(repository, request.inspectionKind)
	// Describe the available frequencies for this plan.
	const { plan } = await loadUserAccess(request.userId)
	const planFrequency = inspectionOwnerFrequency(plan, request.inspectionKind, !!request.githubGrantId)
	const canScheduleWeekly = canScheduleWeeklyInspections(plan, request.inspectionKind, !!request.githubGrantId)
	return {
		status: "previewed",
		githubRepositoryId: repository.githubRepositoryId,
		inspectionPreview: {
			...(checked.inspectionPayer === "customer" ? { isUsingCustomerModel: true } : {}),
			...(checked.customerModelId ? { customerModelId: checked.customerModelId } : {}),
			...(repository.visibility !== "public" ? { isPrivateRepository: true } : {}),
			commitSha: checked.commitSha,
			// a new Topic starts monthly if its owner may choose weekly, and otherwise at its plan's frequency, as a new
			// Security Topic always does
			frequency: canScheduleWeekly && request.inspectionKind !== "security" ? "monthly" : planFrequency,
			...(canScheduleWeekly ? { canScheduleWeekly: true } : {}),
			githubOwner,
			githubName,
			topicName,
			modules,
			...(checked.omittedFileCount ? { omittedFileCount: checked.omittedFileCount } : {}),
			inspectableBytes,
			inspectableFileCount: checked.inspectableFileCount,
			canUseSharedReads: checked.canUseSharedReads,
			estimateCents,
			...inspectionEstimateRange(request.inspectionKind, estimateCents),
			...toInspectionBudgetOverage(remainingBudgetCents, estimateCents),
			defaultInspectionModel: defaultInspectionModel(),
		},
	}
}

// Ask for a new preview if the payer, price or commit changed.
function matchesInspectionEstimate(request: InspectionCreateRequest, checked: CheckedInspectionTopic): boolean {
	const { confirmedPreview, expectedCommitSha, expectedEstimateCents, expectedInspectionPayer } = request
	const { commitSha, estimateCents, repository } = checked

	// each expected payer, commit, and estimate the request names must match
	return (
		(expectedInspectionPayer === undefined || expectedInspectionPayer === checked.inspectionPayer) &&
		(expectedCommitSha === undefined || expectedCommitSha === commitSha) &&
		(expectedEstimateCents === undefined || expectedEstimateCents === estimateCents) &&
		// and so must a confirmed preview's commit, estimate, and repository
		(confirmedPreview?.commitSha === undefined || confirmedPreview.commitSha === commitSha) &&
		(!confirmedPreview ||
			(confirmedPreview.estimateCents === estimateCents &&
				// bind the exact selected bytes and omissions even when the price is unchanged.
				(confirmedPreview.inspectableBytes === undefined ||
					confirmedPreview.inspectableBytes === checked.inspectableBytes) &&
				(confirmedPreview.omittedFileCount === undefined ||
					confirmedPreview.omittedFileCount === (checked.omittedFileCount ?? 0)) &&
				confirmedPreview.githubRepositoryId === repository.githubRepositoryId))
	)
}

/**
 * Creates an inspection Topic, invite-only unless the request names a visibility, with its Inspection Repository and its first
 * Inspection, then reserves the Inspection's spend and starts its workflow.
 */
export async function createInspectionTopic(request: InspectionCreateRequest): Promise<InspectionCreateResult> {
	// Recheck eligibility and repository access before writing or reserving work.
	const checked = await checkInspectionTopic(request, "create")
	if (checked.status !== "checked") {
		return checked
	}

	if (!matchesInspectionEstimate(request, checked)) {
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

	// the Topic, its Inspection Repository, and its first Inspection, where a duplicate that raced past the check is
	// refused. a Security Topic with no choice keeps its plan's frequency
	const scheduledFrequency =
		inspectionKind === "security" && !request.scheduledFrequency
			? null
			: await resolveScheduledInspectionFrequency(userId, inspectionKind, request.scheduledFrequency)

	// the new Topic's id, and the write's outcome
	const topicId = crypto.randomUUID()
	let written: InspectionCreateRefused | InspectionCreateUnavailable | { inspectionId: string }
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
					scheduledFrequency,
					scheduledTime: request.scheduledTime,
					scheduledDayOfWeek: request.scheduledDayOfWeek,
					scheduledWeekOfMonth: request.scheduledWeekOfMonth,
					scheduledTimeZone: request.scheduledTimeZone,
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
		billedUserId: userId,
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
	schedule: Partial<InspectionSchedule>
	handle: DbTransaction
}

/**
 * Writes the Topic, its prompt version, the owner's subscription, its Inspection Repository, its first Inspection's running
 * row, and its Team, after the user-row lock and the limits again, because another create may have taken the last
 * slot since the check.
 */
async function writeInspectionTopic(
	options: WriteInspectionTopicOptions,
): Promise<InspectionCreateRefused | InspectionCreateUnavailable | { inspectionId: string }> {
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

	// Use the same billing decision for confirmation and insertion, even when both estimates match.
	const inspectionBillingPin = await loadInspectionBillingPin(userId, handle, inspectionKind)
	if (inspectionBillingPin.inspectionPayer !== options.inspectionPayer) {
		return { status: "unavailable" }
	}

	// the Topic, invite-only by default, with its tags, its podcast on, no Sources, no Scan, and the schedule asked or the
	// column's default, and its first prompt version
	const { scheduledTime, scheduledDayOfWeek, scheduledTimeZone } = schedule
	await handle.insert(topics).values({
		id: topicId,
		ownerId: userId,
		name,
		tags,
		prompt,
		visibility,
		isPodcastEnabled: true,
		topicKind: "inspection",
		inspectionKind,
		...(scheduledTime ? { scheduledTime } : {}),
		...(scheduledDayOfWeek ? { scheduledDayOfWeek } : {}),
		...(scheduledTimeZone ? { scheduledTimeZone } : {}),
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
		...protectedRepository({ githubOwner, githubName, defaultBranch }, repositoryVisibility),
		repositoryVisibility,
		...protectedModules(modulePaths, repositoryVisibility),
		inspectableBytes: options.inspectableBytes,
		moduleCount: options.modules.length,
		inspectionModel: options.inspectionModel,
		scheduledFrequency: schedule.scheduledFrequency,
		...(schedule.scheduledWeekOfMonth ? { scheduledWeekOfMonth: schedule.scheduledWeekOfMonth } : {}),
	})

	// the first Inspection's running row, and the Team the Topic joins, if any
	const { inspectionId } = await insertRunningInspection(
		{
			topicId,
			billedUserId: userId,
			inspectionKind,
			trigger: "creation",
			pinnedInspectionModel: options.inspectionModel,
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
		inspectionBillingPin,
	)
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
	const inspectionTopicVisibility = toInspectionVisibility({
		visibility: request.visibility,
		isPrivateRepository: isPrivate,
		inspectionKind,
	})
	const { repository } = checked

	// Keep the generated private name out of plaintext metadata and image prompts.
	const defaultName = toInspectionTopicName(repository, inspectionKind)
	const name =
		isPrivate && (!request.name || request.name === defaultName)
			? `${INSPECTION_KIND_NAMES[inspectionKind]} inspection`
			: (request.name ?? defaultName)

	// a private repository's prompt names no repository
	const prompt = isPrivate
		? `Inspect the selected private repository for ${inspectionKind} issues.`
		: toInspectionTopicPrompt(repository, inspectionKind)
	return { name, prompt, visibility: inspectionTopicVisibility }
}

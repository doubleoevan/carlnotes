import { trackEvent } from "@carlnotes/server/analytics"
// mark fixed, dismiss, and restore of an Inspection Finding, which the routes and the MCP tools call. each asks the gate
// for inspectionFinding:update, changes the status under the Topic's row lock that the comparison takes, writes one
// Inspection Finding Event at the commit of the Topic's latest succeeded Inspection, and clears the Topic's shared page
// copies

import type {
	InspectionDismissalReason,
	InspectionFinding,
	InspectionFindingEventKind,
	InspectionFindingStatus,
} from "@carlnotes/contracts/inspectionFindings"
import { db } from "@carlnotes/db"
import { inspectionFindingEvents, inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { and, desc, eq } from "drizzle-orm"
import { isAllowed } from "../authorization"
import { loadViewableTopic } from "../topic/accessibleFindings"
import { readInspectionFinding } from "./inspectionFindingsRead"

// what a member does to a finding
export type InspectionFindingAction =
	| { kind: "markFixed" }
	| { kind: "dismiss"; issueDismissalReason: InspectionDismissalReason }
	| { kind: "restore" }

// what an update returns: a Topic the user may not view or a finding it does not hold, a gate that refused the user,
// an action the finding's status refuses, or the finding as it now is
export type InspectionFindingUpdateResult =
	| { status: "notFound" }
	| { status: "forbidden" }
	| { status: "refused"; findingStatus: InspectionFindingStatus }
	| { status: "updated"; finding: InspectionFinding }

// a finding's status and dismissal reason
type InspectionFindingStatusFields = {
	status: InspectionFindingStatus
	issueDismissalReason: InspectionDismissalReason | null
}

// what an action does to a state: refuses it, leaves it as it is, or changes it with one event
type InspectionFindingTransition =
	| "refused"
	| "unchanged"
	| (InspectionFindingStatusFields & { eventKind: InspectionFindingEventKind })

/**
 * Applies a member's action to an Inspection Finding. A Topic the user may not view returns notFound and one they may
 * view but not update returns forbidden, with nothing changed. An action that the status refuses changes nothing and
 * clears nothing, and an action that leaves the finding as it is writes no event.
 */
export async function updateInspectionFinding({
	userId,
	topicId,
	findingId,
	action: inspectionFindingAction,
}: {
	userId: string
	topicId: string
	findingId: string
	action: InspectionFindingAction
}): Promise<InspectionFindingUpdateResult> {
	// the gate, asked on every update
	const topic = await loadViewableTopic(userId, topicId)
	if (!topic) {
		return { status: "notFound" }
	}
	if (!(await isAllowed(userId, "inspectionFinding:update", topic))) {
		return { status: "forbidden" }
	}

	// the change under the Topic's row lock, which waits for a comparison that holds it
	const change = await db.transaction(async (transaction) => {
		// the lock, then the finding's state read under it
		await transaction.select({ id: topics.id }).from(topics).where(eq(topics.id, topicId)).for("no key update")
		const [finding] = await transaction
			.select({
				status: inspectionFindings.status,
				issueDismissalReason: inspectionFindings.issueDismissalReason,
				lastSeenCommitSha: inspectionFindings.lastSeenCommitSha,
			})
			.from(inspectionFindings)
			.where(and(eq(inspectionFindings.id, findingId), eq(inspectionFindings.topicId, topicId)))
		if (!finding) {
			return { status: "notFound" } as const
		}

		// a refused or unchanged action writes nothing
		const transition = toInspectionFindingTransition(finding, inspectionFindingAction)
		if (transition === "refused") {
			return { status: "refused", findingStatus: finding.status } as const
		}
		if (transition === "unchanged") {
			return { status: "unchanged" } as const
		}

		// the event's commit is the Topic's latest succeeded Inspection's, or the finding's own before any succeeded
		const [latestSucceeded] = await transaction
			.select({ commitSha: inspections.commitSha })
			.from(inspections)
			.where(and(eq(inspections.topicId, topicId), eq(inspections.status, "succeeded")))
			.orderBy(desc(inspections.startedAt))
			.limit(1)
		const commitSha = latestSucceeded?.commitSha ?? finding.lastSeenCommitSha

		// the row and its one event
		const { status, issueDismissalReason, eventKind } = transition
		await transaction
			.update(inspectionFindings)
			.set({ status, issueDismissalReason })
			.where(eq(inspectionFindings.id, findingId))

		// the event names the user and a dismissal's reason
		await transaction
			.insert(inspectionFindingEvents)
			.values({ inspectionFindingId: findingId, kind: eventKind, userId, commitSha, reason: issueDismissalReason })
		return { status: "changed" } as const
	})

	// a finding not held or an action refused returns as it is
	if (change.status === "notFound" || change.status === "refused") {
		return change
	}

	// a change clears the Topic's shared page copies, then the finding returns as the read returns it
	if (change.status === "changed") {
		trackEvent(
			inspectionFindingAction.kind === "dismiss"
				? "inspection_finding_dismissed"
				: inspectionFindingAction.kind === "restore"
					? "inspection_finding_restored"
					: "inspection_finding_marked_fixed",
			userId,
			{
				entryPoint: "api",
				topicId,
				...(inspectionFindingAction.kind === "dismiss" ? { reason: inspectionFindingAction.issueDismissalReason } : {}),
			},
		)
		await clearVisitorPagesOfTopic(topicId)
	}
	const finding = await readInspectionFinding({ topicId, findingId, userId })
	return finding ? { status: "updated", finding } : { status: "notFound" }
}

/**
 * Returns what an action does to a finding's state. Mark fixed sets fixedUnverified from open or reopened. Dismiss sets
 * dismissed with its reason from any status but fixed. Restore sets open from dismissed or fixedUnverified.
 */
export function toInspectionFindingTransition(
	{ status, issueDismissalReason }: InspectionFindingStatusFields,
	action: InspectionFindingAction,
): InspectionFindingTransition {
	switch (action.kind) {
		case "markFixed": {
			// a finding marked fixed already stays as it is
			if (status === "fixedUnverified") {
				return "unchanged"
			}

			// an open or reopened finding is marked fixed, and any other status refuses it
			const isMarkable = status === "open" || status === "reopened"
			return isMarkable
				? { status: "fixedUnverified", issueDismissalReason: null, eventKind: "markedFixed" }
				: "refused"
		}
		case "dismiss": {
			// a fixed finding is refused, and a finding dismissed for the same reason stays as it is
			if (status === "fixed") {
				return "refused"
			}
			if (status === "dismissed" && issueDismissalReason === action.issueDismissalReason) {
				return "unchanged"
			}

			// any other status is dismissed with the reason, a dismissed one's reason replaced
			return { status: "dismissed", issueDismissalReason: action.issueDismissalReason, eventKind: "dismissed" }
		}
		case "restore": {
			// a dismissed finding or one marked fixed returns to open, and any other status refuses it
			const isRestorable = status === "dismissed" || status === "fixedUnverified"
			return isRestorable ? { status: "open", issueDismissalReason: null, eventKind: "restored" } : "refused"
		}
	}
}

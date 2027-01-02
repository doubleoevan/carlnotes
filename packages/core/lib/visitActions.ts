import type { AnalyticsEventProperties, VisitAnalyticsEvent } from "@carlnotes/contracts/analyticsEvents"
import { isOfferToken } from "@carlnotes/contracts/topicTransfers"
import { useEffect, useEffectEvent, useRef } from "react"

type VisitEventSender = (visitEventName: VisitAnalyticsEvent, visitProperties?: AnalyticsEventProperties) => void
let sendVisitEvent: VisitEventSender | undefined

/** Installs the anonymous sender for this platform. */
export function configureVisitActions(visitEventSender: VisitEventSender): void {
	sendVisitEvent = visitEventSender
}

/** Reports an action without blocking the interaction on a provider failure. */
export function visitAction(visitEventName: VisitAnalyticsEvent, visitProperties?: AnalyticsEventProperties): void {
	try {
		sendVisitEvent?.(visitEventName, visitProperties)
	} catch {
		// keep interactions working when a provider fails
	}
}

/** Counts the first presentation, including a cached result, and ignores redraws. */
export function useVisitAction(
	visitEventName: VisitAnalyticsEvent,
	presentationKey: unknown,
	visitProperties?: AnalyticsEventProperties,
): void {
	// read the latest properties without rescheduling on each new object
	const lastPresentationKey = useRef<unknown>(null)
	const reportPresentation = useEffectEvent((presentedEventName: VisitAnalyticsEvent) =>
		visitAction(presentedEventName, visitProperties),
	)
	useEffect(() => {
		// count each new presentation once across renders
		if (presentationKey !== null && presentationKey !== undefined && presentationKey !== lastPresentationKey.current) {
			reportPresentation(visitEventName)
		}
		lastPresentationKey.current = presentationKey
	}, [visitEventName, presentationKey])
}

// emit only fixed page events after navigation commits
const visitEventsBySection: Record<string, VisitAnalyticsEvent> = {
	activity: "visit_activity_opened",
	topics: "visit_topic_section_selected",
	teams: "visit_team_section_selected",
	profiles: "visit_profile_section_selected",
	admin: "visit_admin_section_opened",
	invite: "visit_invite_opened",
	"open-web": "visit_web_link_opened",
}

/** Counts named sections and chat visits after navigation commits. */
export function visitPageAction(pagePath: string): void {
	const [, pageSection, pageSubject, pageDetail] = pagePath.split("/")
	if (pageSection === "chat" || (pageDetail === "chat" && (pageSection === "teams" || pageSection === "topics"))) {
		visitAction("visit_chat_opened")
		return
	}

	// leave nested views such as Topics and Specials to their own actions
	if (pageDetail || pageSubject === "specials" || (pageSection === "topics" && pageSubject)) {
		return
	}

	// skip the page of a Transfer Offer, which has an invite's address and counts its own visits
	if (pageSubject && isOfferToken(pageSubject)) {
		return
	}

	// record the section selected at its root
	if (pageSection && Object.hasOwn(visitEventsBySection, pageSection)) {
		const sectionEvent = visitEventsBySection[pageSection]
		if (sectionEvent) {
			visitAction(sectionEvent)
		}
	}

	// attribute supported email links by destination
	if (pageSection === "reset-password" || pageSection === "unsubscribe") {
		visitAction("visit_email_link_opened", { kind: pageSection })
	}
}

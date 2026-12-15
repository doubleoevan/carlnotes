// visit analytics: how many people open which page and what they play, click, and share there, with nothing stored
// on their device and nobody identified
import type { AnalyticsEventProperties, VisitAnalyticsEvent } from "@carlnotes/contracts/analyticsEvents"
import { toClientTelemetry } from "@carlnotes/contracts/clientTelemetry"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toReportedPath } from "@carlnotes/contracts/reportedPath"
import {
	badgeVisitKind,
	type FilmVisitEvents,
	toPlayerVisitEvent,
	toReportedEvent as toReportedVisitEvent,
	toVisitRef,
	visitProperties,
} from "@carlnotes/contracts/visitAnalytics"
import { configureVisitActions, visitPageAction } from "@carlnotes/core/lib/visitActions"
import type { CaptureResult, PostHog } from "posthog-js"
import { recordBrowserAction } from "./browserMonitoring"

let visitAnalyticsClient: PostHog | undefined
let starting: Promise<void> | undefined
const queuedVisits: { event: string; properties: AnalyticsEventProperties; timestamp: Date }[] = []

// send a visit event, or queue it with its page and time until the client loads. no key sends nothing
function sendVisit(visitEventName: string, visitPropertiesInput?: AnalyticsEventProperties): void {
	if (!import.meta.env.VITE_POSTHOG_KEY) {
		return
	}

	// a loaded client sends at once
	if (visitAnalyticsClient) {
		visitAnalyticsClient.capture(visitEventName, visitPropertiesInput)
	} else {
		// before the load, queue the event with the page it happened on
		const queuedProperties: AnalyticsEventProperties = { ...visitPropertiesInput }
		if (typeof window !== "undefined") {
			queuedProperties.$pathname = toReportedPath(window.location.pathname)
		}

		// keep the most recent hundred events during startup
		if (queuedVisits.length >= 100) {
			queuedVisits.shift()
		}
		queuedVisits.push({ event: visitEventName, properties: queuedProperties, timestamp: new Date() })
	}
}

/**
 * Starts the visit analytics, or does nothing if no key is set, which is the self-host path.
 */
export function startVisitAnalytics(): Promise<void> {
	const projectKey = import.meta.env.VITE_POSTHOG_KEY
	if (!projectKey) {
		return Promise.resolve()
	}

	// load the client once, then send the queued events at their own times. a failed load drops the queue
	starting ??= import("posthog-js")
		.then(({ default: posthog }) => {
			initializeVisitAnalytics(posthog, projectKey)
			visitAnalyticsClient = posthog

			// the queued events, sent at the times they happened
			for (const {
				event: queuedEventName,
				properties: queuedVisitProperties,
				timestamp: visitTimestamp,
			} of queuedVisits.splice(0)) {
				posthog.capture(queuedEventName, queuedVisitProperties, { timestamp: visitTimestamp })
			}
		})
		.catch(() => {
			// a failed load drops the queue and lets a later start try again
			queuedVisits.length = 0
			starting = undefined
		})
	return starting
}

function initializeVisitAnalytics(posthog: PostHog, projectKey: string): void {
	posthog.init(projectKey, {
		api_host: import.meta.env.VITE_POSTHOG_HOST,
		// every event posthog sends passes through here, including the page leave it captures on its own
		before_send: toReportedEvent,
		// nothing is stored on the visitor's device, so there is no cookie to ask about
		cookieless_mode: "always",
		// cookieless mode does not stop an identification on its own. this makes one a no-op
		person_profiles: "never",
		// a visit is all this collects. no click, keystroke, form value, or recording
		autocapture: false,
		disable_session_recording: true,
		// the router captures each view instead, since one navigation covers the whole visit
		capture_pageview: false,
		// the leave is what gives a session its exit page and its duration
		capture_pageleave: true,
		// each page's web vitals, with no element or resource url attached, from code the app bundles itself
		capture_performance: { web_vitals: true, web_vitals_attribution: false },
		disable_external_dependency_loading: true,
	})

	// attach the same platform dimensions as server and native events
	posthog.register({
		$process_person_profile: false,
		...toClientTelemetry((headerName) => (headerName === "user-agent" ? navigator.userAgent : null)),
		environment: import.meta.env.DEV ? "development" : "production",
	})

	// the web vitals code loads as the app's own chunk after startup, then its capture starts.
	// a chunk that is blocked or gone after a deploy loses only the web vitals
	import("posthog-js/dist/web-vitals").then(() => posthog.webVitalsAutocapture?.startIfEnabled()).catch(() => undefined)
}

/**
 * Reports one page view, with the known ref its url names. The path it reports is rewritten with every other event's.
 */
export function captureVisit(): void {
	if (typeof window === "undefined") {
		sendVisit("$pageview")
		return
	}

	// the page's url without its query, and the ref that opened it if it is a known one
	visitPageAction(window.location.pathname)
	const visitRef = toVisitRef(window.location.search)
	if (visitRef === "inspection-badge" && /^\/topics\/[^/]+(?:\/[^/]+)?\/?$/.test(window.location.pathname)) {
		const badgeInspectionKind = badgeVisitKind(new URLSearchParams(window.location.search).get("badgeKind"))
		sendVisit("visit_inspection_badge_clicked", { kind: badgeInspectionKind })
	}
	sendVisit("$pageview", {
		$current_url: window.location.origin + toReportedPath(window.location.pathname),
		...(visitRef ? { ref: visitRef } : {}),
	})
}

/**
 * Reports one visit event by name. A no-op if VITE_POSTHOG_KEY is not set.
 */
export function captureVisitEvent(
	visitEventName: VisitAnalyticsEvent,
	visitPropertiesInput: AnalyticsEventProperties = {},
): void {
	recordBrowserAction(visitEventName)
	sendVisit(visitEventName, visitProperties(visitEventName, visitPropertiesInput))
}

/**
 * Reports one film visit event with only the ids and short codes its type allows.
 */
export function captureFilmVisitEvent<Event extends keyof FilmVisitEvents>(
	event: Event,
	properties: FilmVisitEvents[Event],
): void {
	captureVisitEvent(event, properties)
}

/**
 * Reports a play or a finish of an episode, naming the episode and its topic only if the topic is public.
 */
export function captureEpisodeVisitEvent(
	event: "visit_episode_played" | "visit_episode_completed",
	podcastEpisode: PodcastEpisode,
): void {
	const playerVisitEvent = toPlayerVisitEvent(event, podcastEpisode)
	if (playerVisitEvent) {
		captureVisitEvent(playerVisitEvent.event, playerVisitEvent.properties)
	}
}

// share the privacy policy with native visit analytics
export { toPublicTopicProperties } from "@carlnotes/contracts/visitAnalytics"

/** Redacts SDK events using the shared visit privacy policy. */
export const toReportedEvent: (event: CaptureResult | null) => CaptureResult | null = toReportedVisitEvent

configureVisitActions(captureVisitEvent)

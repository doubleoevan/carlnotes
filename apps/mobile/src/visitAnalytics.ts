import type { AnalyticsEventProperties, VisitAnalyticsEvent } from "@carlnotes/contracts/analyticsEvents"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toReportedPath } from "@carlnotes/contracts/reportedPath"
import { mobileDevice } from "@carlnotes/contracts/telemetryPrivacy"
import {
	type FilmVisitEvents,
	toPlayerVisitEvent,
	toReportedEvent,
	visitProperties,
} from "@carlnotes/contracts/visitAnalytics"
import { configureVisitActions, visitPageAction } from "@carlnotes/core/lib/visitActions"
import PostHog from "posthog-react-native"
import { deviceTelemetry } from "./deviceTelemetry"

function nativeVisitDimensions(): Record<string, string | boolean> {
	// keep the device family without the owner's device name
	const { model: deviceModel } = mobileDevice({ model: deviceTelemetry.deviceModel })
	const deviceFields: Record<string, string | boolean> = {
		entryPoint: "mobile",
		platform: "mobile",
		browserPlatform: deviceTelemetry.browserPlatform,
		isInAppBrowser: false,
		environment: __DEV__ ? "development" : "production",
	}
	if (deviceModel) {
		deviceFields.deviceModel = deviceModel
	}

	// keep only numeric release and build components
	for (const deviceFieldName of ["osVersion", "appVersion", "appBuild"] as const) {
		const deviceFieldValue = deviceTelemetry[deviceFieldName]
		if (deviceFieldValue && /^\d{1,10}(?:\.\d{1,6}){0,3}$/.test(deviceFieldValue)) {
			deviceFields[deviceFieldName] = deviceFieldValue
		}
	}
	return deviceFields
}

// keep anonymous visit identifiers and queued events in memory for this app runtime only
const projectKey = process.env.EXPO_PUBLIC_POSTHOG_KEY
const nativeVisitProperties = projectKey ? nativeVisitDimensions() : undefined
export const visitAnalytics = projectKey
	? new PostHog(projectKey, {
			host: process.env.EXPO_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com",
			persistence: "memory",
			enableSessionReplay: false,
			captureAppLifecycleEvents: false,
			disableGeoip: true,
			disableRemoteFeatureFlags: true,
			before_send: (capturedEvent) => {
				if (!capturedEvent) {
					return capturedEvent
				}
				// sanitize SDK fields before attaching trusted native dimensions
				capturedEvent.properties ??= {}
				const reportedVisitEvent = toReportedEvent(capturedEvent)
				if (reportedVisitEvent?.properties) {
					Object.assign(reportedVisitEvent.properties, nativeVisitProperties, { $process_person_profile: false })
				}
				return reportedVisitEvent
			},
		})
	: undefined

/** Records the web's visit event names with the native device context. */
export function captureVisitEvent(
	visitEventName: VisitAnalyticsEvent,
	visitPropertiesInput: AnalyticsEventProperties = {},
): void {
	visitAnalytics?.capture(visitEventName, visitProperties(visitEventName, visitPropertiesInput))
}

/** Records a screen by its route pattern without a note, topic, profile, or invitation identity. */
export function captureVisit(pathname: string): void {
	visitPageAction(pathname)
	visitAnalytics?.screen(toReportedPath(pathname))
}

// public topic attribution follows the same rule in both clients
export { toPublicTopicProperties } from "@carlnotes/contracts/visitAnalytics"

/**
 * Records episode actions with the shared public-only attribution policy and platform context.
 */
export function captureEpisodeVisitEvent(
	event: "visit_episode_played" | "visit_episode_completed",
	episode: PodcastEpisode,
): void {
	const playerVisitEvent = toPlayerVisitEvent(event, episode)
	if (playerVisitEvent) {
		captureVisitEvent(playerVisitEvent.event, playerVisitEvent.properties)
	}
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

configureVisitActions(captureVisitEvent)

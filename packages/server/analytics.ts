// product analytics: a user's event keyed to the user id, a bot's or an app's keyed to its name, and the browser's
// anonymous visit. off unless POSTHOG_API_KEY is set
import type {
	AnalyticsEventProperties,
	BotAnalyticsEvent,
	UserAnalyticsEvent,
	VisitorAnalyticsEvent,
} from "@carlnotes/contracts/analyticsEvents"
import { safeProperties } from "@carlnotes/contracts/telemetryPrivacy"
import { PostHog } from "posthog-node"

/**
 * Records one product event for a user. A no-op if `POSTHOG_API_KEY` isn't set.
 * Properties are short identifiers only. Event history cannot be backfilled.
 */
export function trackEvent(
	userEventName: UserAnalyticsEvent,
	userId: string,
	userEventProperties?: AnalyticsEventProperties,
): void {
	// a send failure must never surface to the caller. the event is telemetry, not work
	try {
		analyticsClient()?.capture({
			distinctId: userId,
			event: userEventName,
			properties: safeProperties(userEventProperties),
		})
	} catch {
		console.error(`analytics capture failed for ${userEventName}`)
	}
}

/**
 * Records one event for a bot or an app, keyed to its name. The capture never creates a person profile.
 */
export function trackBotEvent(
	botEventName: BotAnalyticsEvent,
	botName: string,
	botEventProperties?: AnalyticsEventProperties,
): void {
	// a send failure must never surface to the caller. the event is telemetry, not work
	try {
		analyticsClient()?.capture(toBotCapture(botEventName, botName, botEventProperties))
	} catch {
		console.error(`analytics capture failed for ${botEventName}`)
	}
}

// the distinct id every visitor event shares. the capture never creates a person profile
const VISITOR_DISTINCT_ID = "visitor"

/**
 * Records one event for a visitor with no account, keyed to the shared visitor id.
 */
export function trackVisitorEvent(
	visitorEventName: VisitorAnalyticsEvent,
	visitorEventProperties?: AnalyticsEventProperties,
): void {
	// a send failure must never surface to the caller. the event is telemetry, not work
	try {
		analyticsClient()?.capture({
			distinctId: VISITOR_DISTINCT_ID,
			event: visitorEventName,
			properties: { ...anonymousFields(visitorEventProperties), $process_person_profile: false },
		})
	} catch {
		console.error(`analytics capture failed for ${visitorEventName}`)
	}
}

// a bot event's capture: the bot's name as its distinct id, the event, and its properties
type BotCapture = { uuid?: string; distinctId: string; event: BotAnalyticsEvent; properties: AnalyticsEventProperties }

/**
 * The capture a bot event sends, with `$process_person_profile` false beside the event's own properties.
 */
export function toBotCapture(
	botEventName: BotAnalyticsEvent,
	botName: string,
	botEventProperties?: AnalyticsEventProperties,
): BotCapture {
	// exclude customer-supplied OAuth client names
	const isMcpClientEvent = botEventName === "mcp_connected" || botEventName === "mcp_tool_called"
	const distinctId = isMcpClientEvent ? toMcpClientKind(botName) : botName

	// reuse the Inspection UUID for retries of its single start event
	const inspectionId = botEventProperties?.inspectionId
	const isInspectionStart =
		botEventName === "inspection_started" &&
		typeof inspectionId === "string" &&
		/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(inspectionId)
	return {
		...(isInspectionStart ? { uuid: inspectionId } : {}),
		distinctId,
		event: botEventName,
		properties: {
			...anonymousFields(botEventProperties),
			...(isMcpClientEvent && botEventProperties?.clientName ? { clientName: distinctId } : {}),
			$process_person_profile: false,
		},
	}
}

// the analytics client, built on first use. null means no key, so analytics never starts
let analytics: PostHog | null | undefined

// the analytics client on demand, built once. a missing key leaves it null forever
function analyticsClient(): PostHog | null {
	if (analytics === undefined) {
		const apiKey = Bun.env.POSTHOG_API_KEY
		analytics = apiKey ? new PostHog(apiKey, { host: Bun.env.POSTHOG_HOST }) : null
	}
	return analytics
}

/**
 * Flushes pending events before a short-lived process exits. Safe to call whether or not analytics started.
 */
export async function shutdownAnalytics(): Promise<void> {
	// a flush failure must never change the analytics run's result
	try {
		await analytics?.shutdown()
	} catch {
		console.error("analytics shutdown failed")
	}
}

function toMcpClientKind(clientName: string): string {
	const normalizedClientName = clientName.toLowerCase()
	return ["claude", "chatgpt", "codex", "gemini", "cursor"].includes(normalizedClientName)
		? normalizedClientName
		: "other"
}

// keep account dimensions out of public requests and system jobs
function anonymousFields(eventProperties?: AnalyticsEventProperties): AnalyticsEventProperties {
	const anonymousProperties = safeProperties(eventProperties)
	for (const accountField of [
		"plan",
		"fromPlan",
		"checkoutPlan",
		"userId",
		"accountId",
		"sessionId",
		"recipientUserId",
		"clientName",
	]) {
		delete anonymousProperties[accountField]
	}
	return anonymousProperties
}

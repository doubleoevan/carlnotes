// analytics tests for the fallback default without a key, a bot capture's shape, and the cta tag validation
import { expect, test } from "bun:test"
import { toCtaTag } from "@carlnotes/contracts/signupCta"
import { toBotCapture, trackBotEvent, trackEvent } from "./analytics"
import { saveEnvSettings } from "./savedEnvSettings"

// a bot's capture is keyed to the bot's name and never creates a person profile
test("toBotCapture keys the event to the bot and turns the person profile off", () => {
	expect(toBotCapture("crawler_fetched", "googlebot", { routeShape: "/topics/:id/:slug", status: 200 })).toEqual({
		distinctId: "googlebot",
		event: "crawler_fetched",
		properties: { routeShape: "/topics/:id/:slug", status: 200, $process_person_profile: false },
	})
	expect(toBotCapture("mcp_connected", "claude").properties).toEqual({ $process_person_profile: false })
})

// only a well-formed slug becomes an event property, so a tampered cookie never reaches analytics
test("toCtaTag admits slugs and rejects everything else", () => {
	// the tags the ui actually sets pass through
	expect(toCtaTag("subscribe")).toBe("subscribe")
	expect(toCtaTag("topic-quota")).toBe("topic-quota")

	// absence, junk, and anything a cookie editor could inject are dropped instead of being sent
	expect(toCtaTag(null)).toBe(null)
	expect(toCtaTag("")).toBe(null)
	expect(toCtaTag("has spaces")).toBe(null)
	expect(toCtaTag("<script>")).toBe(null)
	expect(toCtaTag("x".repeat(41))).toBe(null)
})

// without a key, nothing is sent
test("analytics is a no-op without its key", () => {
	// clear the key so the run is deterministic regardless of the calling shell's environment
	const restoreEnvSettings = saveEnvSettings(["POSTHOG_API_KEY"])
	delete Bun.env.POSTHOG_API_KEY

	try {
		// a call without a key should not throw an error, for a user's event or a bot's
		expect(() => trackEvent("signup_completed", "user-1")).not.toThrow()
		expect(() => trackBotEvent("crawler_fetched", "googlebot")).not.toThrow()
	} finally {
		restoreEnvSettings()
	}
})

test("all three senders strip nested content and isolate account fields at transport capture", () => {
	// replace the provider before importing the singleton in a fresh Bun process
	const analyticsProbeResult = Bun.spawnSync(
		[
			process.execPath,
			"-e",
			`
	import {mock} from "bun:test"

	// intercept analytics before loading the server senders
	const events=[]
	mock.module("posthog-node",()=>({PostHog:class{capture(event){events.push(event);throw Error("private") } shutdown(){ throw Error("private") }}}))
	const api=await import("./analytics")

	// exercise account, visitor, tool and worker events with private fields
	const properties={query:"private",content:"private",headers:{authorization:"private"},plan:"free",userId:"private01234567890123456789",count:0}
	api.trackEvent("account_updated","account",{plan:"free",count:0,query:"private"})
	api.trackVisitorEvent("news_requested",properties)
	api.trackBotEvent("mcp_tool_called","private",{...properties,clientName:"private",tool:"search",outcome:"ok"})
	api.trackBotEvent("workflow_finished","worker",properties)
	// flush failures without exposing provider errors
	await api.shutdownAnalytics()
	console.log(JSON.stringify(events))
	`,
		],
		{ cwd: import.meta.dir, env: { PATH: process.env.PATH, POSTHOG_API_KEY: "fixture" } },
	)

	// check that the account keeps its plan and measured zero
	expect(analyticsProbeResult.exitCode).toBe(0)
	expect(analyticsProbeResult.stderr.toString()).not.toContain("private")
	expect(analyticsProbeResult.stderr.toString()).toContain("analytics shutdown failed")
	const capturedEvents = JSON.parse(analyticsProbeResult.stdout.toString())
	expect(capturedEvents).toHaveLength(4)
	expect(capturedEvents[0].properties).toEqual({ plan: "free", count: 0 })

	// disable profiles and remove account details from anonymous events
	for (const capturedEvent of capturedEvents.slice(1)) {
		expect(capturedEvent.properties.$process_person_profile).toBe(false)
		expect(capturedEvent.properties.plan).toBeUndefined()
		expect(capturedEvent.properties.count).toBe(0)
	}

	// conceal the unrecognized client name and private fields
	expect(capturedEvents[2].distinctId).toBe("other")
	expect(JSON.stringify(capturedEvents)).not.toContain("private")
})

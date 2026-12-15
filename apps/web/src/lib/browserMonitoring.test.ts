import { expect, mock, test } from "bun:test"
import { apiTraceTarget } from "@carlnotes/contracts/telemetryPrivacy"
import { startBrowserMonitoring } from "./browserMonitoring"

test("a production embed never imports Sentry or starts a client", async () => {
	const loadMonitoringSdk = mock(async () => {
		throw Error()
	})
	await startBrowserMonitoring(new URL("https://carlnotes.com/embed/topics/123"), "configured", true, loadMonitoringSdk)
	expect(loadMonitoringSdk).not.toHaveBeenCalled()
})

test("only the CarlNotes API can receive trace context", () => {
	expect(apiTraceTarget.test("https://carlnotes.com/api/topics")).toBe(true)
	for (const pagePath of [
		"https://carlnotes.com.evil.org/api/topics",
		"https://carlnotes.com@evil.org/api/topics",
		"https://elsewhere.org/api/",
		"http://carlnotes.com/api/",
		"https://carlnotes.com/api/auth/token",
		"https://carlnotes.com/api/auth?secret",
		"https://carlnotes.com/api/health/ready",
		"https://carlnotes.com/api/webhooks/github",
		"https://carlnotes.com/api/avatars/id?v=1",
		"https://carlnotes.com/api/github-app/setup",
		"https://carlnotes.com/api/github-app/callback?code=private",
		"https://carlnotes.com/api/podcast-feeds/token/episodes/id/audio.mp3",
		"https://carlnotes.com/api/recent-updates-video/media/id/audio?token=private",
		"https://carlnotes.com/api/episodes/id/video.mp4",
		"https://carlnotes.com/api/episodes/id/captions.vtt",
	]) {
		expect(apiTraceTarget.test(pagePath)).toBe(false)
	}
})

test("browser monitoring requires a production CarlNotes page and a DSN", async () => {
	// skip the SDK import for previews or missing settings and tolerate a blocked chunk
	const loadMonitoringSdk = mock(async () => {
		throw Error("blocked")
	})

	// exclude unconfigured, development and preview pages
	const pageUrl = new URL("https://carlnotes.com/search")
	await startBrowserMonitoring(pageUrl, undefined, true, loadMonitoringSdk)
	await startBrowserMonitoring(pageUrl, "configured", false, loadMonitoringSdk)
	await startBrowserMonitoring(new URL("https://preview.example.org"), "configured", true, loadMonitoringSdk)
	expect(loadMonitoringSdk).not.toHaveBeenCalled()

	// tolerate a blocked SDK on a configured page
	await startBrowserMonitoring(pageUrl, "configured", true, loadMonitoringSdk)
	expect(loadMonitoringSdk).toHaveBeenCalledTimes(1)
})

test("the browser SDK captures separate faults and navigation with no private context", () => {
	const monitoringProbeResult = Bun.spawnSync(
		[
			process.execPath,
			"-e",
			`
	const browser=await import("./browserMonitoring")
	let options,traceOptions
	const sent=[]
	const sdk={
		init(config){options=config},
		globalHandlersIntegration:()=>({name:"handlers"}),dedupeIntegration:()=>({name:"dedupe"}),
		browserTracingIntegration(config){traceOptions=config;return {name:"navigation"}},
		captureException(error){sent.push(options.beforeSend({exception:{values:[{value:error.message,stacktrace:{frames:[{filename:"/private.ts",function:"private",lineno:5}]}}]},user:{email:"private"},request:{headers:{cookie:"private"}}}))}
	}

	// make the first queued capture and one live capture fail
	const sendFault=sdk.captureException
	let attempts=0
	sdk.captureException=(error)=>{
		attempts++
		if(attempts===1||attempts===3)throw Error("provider unavailable")
		sendFault(error)
	}

	// continue reporting after each provider failure
	const url=new URL("https://carlnotes.com/topics/private/private")
	const startup=browser.startBrowserMonitoring(url,"fixture",true,async()=>sdk)
	browser.reportRouteFault(Error("discarded"))
	browser.reportRouteFault(Error("private"))
	await startup

	// exercise the active client after startup
	browser.reportRouteFault(Error("discarded"))
	browser.reportRouteFault(Error("private"))

	// capture a transaction containing a private request
	sent.push(options.beforeSendTransaction({transaction:url.pathname,spans:[{description:"GET /private?q=private",data:{response:"private"}}]}))
	// start navigation while location still points to the previous Topic
	const destination=traceOptions.beforeStartSpan({name:"/search?q=private"}).name
	console.log(JSON.stringify({destination,sent,attempts,auto:options.defaultIntegrations,handlers:options.integrations.map(i=>i.name),trusted:traceOptions.shouldCreateSpanForRequest("/api/topics"),external:traceOptions.shouldCreateSpanForRequest("https://external.org/api/topics"),crumb:options.beforeBreadcrumb({data:"private"})}))
	`,
		],
		{ cwd: import.meta.dir, env: { PATH: process.env.PATH } },
	)
	expect(monitoringProbeResult.exitCode).toBe(0)
	const monitoringProbePayload = JSON.parse(monitoringProbeResult.stdout.toString())
	expect(monitoringProbePayload).toMatchObject({
		destination: "/search",
		attempts: 4,
		auto: false,
		handlers: ["handlers", "dedupe", "navigation"],
		trusted: true,
		external: false,
		crumb: null,
	})
	expect(monitoringProbePayload.sent).toHaveLength(3)
	expect(monitoringProbePayload.sent[2].transaction).toBe("/topics/:id/:slug")
	expect(JSON.stringify(monitoringProbePayload)).not.toContain("private")
})

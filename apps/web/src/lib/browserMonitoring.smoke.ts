import { expect, test } from "bun:test"
import { chromium } from "playwright-core"

// run the browser integrations with Playwright intercepting every request
const debugId = "017aedc4-2108-44a8-8009-abcdeffedec1"
const monitoringEntryScript = `
import * as sdk from "@sentry/browser"
import posthog from "posthog-js"
import {startBrowserMonitoring, reportRouteFault} from "./browserMonitoring"
import {captureVisit,captureVisitEvent,startVisitAnalytics} from "./visitAnalytics"
const sent=window.sent=[]
const visits=window.visits=[]
const init=posthog.init.bind(posthog)

// exercise before_send in automated Chrome
posthog.init=(token,options)=>init(token,{...options,opt_out_useragent_filter:true,before_send:e=>{
 const clean=options.before_send(e)
 visits.push(structuredClone(clean))
 return clean
}})

// collect Sentry envelopes locally and report a fault during startup
const start=startBrowserMonitoring(new URL(location.href),"https://public@127.0.0.1:9/1",true,async()=>({...sdk,init:opts=>sdk.init({...opts,release:"43a12527",transport:()=>({send:async env=>{sent.push(env);return{statusCode:200}},flush:async()=>true}),tracesSampleRate:1})}))
reportRouteFault(Error("secret_marker_startup"))
start.then(async()=>{
 // leave the embedded page free of client activity
 if(location.pathname.startsWith("/embed/")){window.ready=true;return}

 // queue a visit and an empty search before analytics loads
 captureVisit()
 captureVisitEvent("visit_search_run",{resultCount:0,query:"secret_marker"})
 await startVisitAnalytics()

 // exercise the four web vitals with private attribution data
 for(const name of ["LCP","FCP","INP","CLS"]){
  posthog.capture('$web_vitals',{['$web_vitals_'+name+'_event']:{name,value:1,navigationURL:location.href,attribution:"secret_marker"}})
 }

 // compare an API request with a redirect and an external request
 await fetch("/api/topics/secret_marker?q=secret_marker")
 await fetch("/api/avatars/secret_marker")
 await fetch("https://example.test/api/topics/secret_marker")

 // trigger separate router, uncaught and promise faults
 reportRouteFault(Error("secret_marker_router"))
 setTimeout(()=>{throw Error("secret_marker_global")},0)
 Promise.reject(Error("secret_marker_rejection"))

 // simulate leaving the page after capture
 window.dispatchEvent(new PageTransitionEvent("pagehide"))
 window.ready=true
})
`

async function bundleMonitoringProbe(): Promise<string> {
	// resolve the test entry beside the production client so it imports the same SDKs
	const probeBuildResult = await Bun.build({
		entrypoints: [import.meta.path],
		target: "browser",
		define: {
			"import.meta.env.DEV": "false",
			"import.meta.env.VITE_POSTHOG_KEY": JSON.stringify("phc_test"),
			"import.meta.env.VITE_POSTHOG_HOST": JSON.stringify("https://telemetry.test"),
		},
		plugins: [
			{
				name: "browser-probe",
				setup(pluginBuilder) {
					pluginBuilder.onLoad({ filter: /browserMonitoring\.smoke\.ts$/ }, () => ({
						loader: "js",
						contents: monitoringEntryScript,
						resolveDir: import.meta.dir,
					}))
				},
			},
		],
	})
	const monitoringScript = probeBuildResult.outputs[0]
	if (!monitoringScript) {
		throw Error("Missing smoke bundle")
	}
	return `try{const s=new Error().stack;if(s)(globalThis._sentryDebugIds??={})[s]="${debugId}"}catch{}\n//# debugId=${debugId}\n${await monitoringScript.text()}`
}

test("browser faults, visits, vitals and API requests stay private and embeds have no error client", async () => {
	// disable DNS and fulfill all requests in memory, including cross-origin requests
	const monitoringScriptText = await bundleMonitoringProbe()
	const testBrowser = await chromium.launch({
		channel: "chrome",
		args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
	})
	try {
		const browserContext = await testBrowser.newContext({
			serviceWorkers: "block",
		})
		const traceHeaderChecks: boolean[][] = []
		await browserContext.route("**/*", async (interceptedRoute) => {
			const browserRequest = interceptedRoute.request()
			const requestUrl = new URL(browserRequest.url())
			if (browserRequest.isNavigationRequest()) {
				return interceptedRoute.fulfill({
					contentType: "text/html",
					body: '<script type="module" src="/secret_marker.js"></script>',
				})
			}
			if (requestUrl.pathname === "/secret_marker.js") {
				return interceptedRoute.fulfill({ contentType: "text/javascript", body: monitoringScriptText })
			}

			// record only the presence of trace headers
			if (requestUrl.pathname.startsWith("/api/")) {
				traceHeaderChecks.push([
					Boolean(browserRequest.headers()["sentry-trace"]),
					Boolean(browserRequest.headers().baggage),
				])
			}
			return interceptedRoute.fulfill({
				headers: { "access-control-allow-origin": "*" },
				contentType: "application/json",
				body: "{}",
			})
		})

		// open the embed and the full page in separate tabs
		for (const pagePath of ["/embed/topics/secret_marker", "/topics/secret_marker/secret_marker?q=secret_marker"]) {
			const browserPage = await browserContext.newPage()
			await browserPage.goto(`https://carlnotes.com${pagePath}`, { timeout: 12000 })
			await browserPage.waitForFunction("window.ready", undefined, { timeout: 8000 })

			// verify the embed produced no envelopes or headers
			if (pagePath.startsWith("/embed")) {
				expect(await browserPage.evaluate("window.sent")).toEqual([])
				expect(traceHeaderChecks).toHaveLength(0)
				await browserPage.close()
				continue
			}

			// wait for the navigation transaction and all four independent faults
			await browserPage.waitForFunction("window.sent.length>=5", undefined, { timeout: 10000 })
			const capturedEnvelopes = await browserPage.evaluate<[{ type: string }, { debug_meta: { images: unknown[] } }][]>(
				"window.sent.flatMap(env=>env[1])",
			)
			const capturedVisitEvents = await browserPage.evaluate<{ event: string }[]>("window.visits")
			const storageCounts = await browserPage.evaluate("[localStorage.length,sessionStorage.length,document.cookie]")
			expect(storageCounts).toEqual([0, 0, ""])
			expect(JSON.stringify([capturedEnvelopes, capturedVisitEvents])).not.toContain("secret_marker")
			expect(traceHeaderChecks).toEqual([
				[true, true],
				[false, false],
				[false, false],
			])

			// match all four faults to the same release artifact
			const capturedFaults = capturedEnvelopes.filter(([envelopeHeader]) => envelopeHeader.type === "event")
			expect(capturedFaults).toHaveLength(4)
			for (const [, capturedFault] of capturedFaults) {
				expect(capturedFault.debug_meta.images[0]).toMatchObject({ debug_id: debugId, code_file: `${debugId}.js` })
			}

			// check the transaction and queued visit counts
			expect(capturedEnvelopes.some(([envelopeHeader]) => envelopeHeader.type === "transaction")).toBe(true)
			const visitEventNames = capturedVisitEvents.map((visitEvent: { event: string }) => visitEvent.event)
			expect(visitEventNames.filter((visitEventName) => visitEventName === "$pageview")).toHaveLength(1)
			expect(visitEventNames.filter((visitEventName) => visitEventName === "visit_search_run")).toHaveLength(1)
			expect(visitEventNames).toContain("$pageleave")

			// check that the visit stream retained all four metrics
			for (const webVitalName of ["LCP", "INP", "CLS", "FCP"]) {
				expect(JSON.stringify(capturedVisitEvents)).toContain(`$web_vitals_${webVitalName}_event`)
			}
			await browserPage.close()
		}
	} finally {
		// close Chrome even when a capture assertion fails
		await testBrowser.close()
	}
}, 40000)

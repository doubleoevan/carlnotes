import { expect, test } from "bun:test"

test("native SDK hooks and the share handoff keep private data on device", () => {
	// load the native adapters against in-memory providers in their own module graph
	const nativeTelemetryProbeResult = Bun.spawnSync(
		[
			process.execPath,
			"-e",
			`
	import {mock} from "bun:test"

	// collect events in an isolated production-mode client
	globalThis.__DEV__=false
	let sentry,share="dismissed"
	const sent=[]

	// simulate the initial closed state of a native search result
	const react=await import("react")
	mock.module("react",()=>({...react,useState:initial=>[initial,()=>{}]}))

	// simulate the device and share sheet locally
	mock.module("react-native",()=>({Platform:{OS:"ios"},Share:{sharedAction:"sent",share:async()=>{if(share==="error")throw Error("private");return {action:share}}}}))
	mock.module("expo-application",()=>({nativeApplicationVersion:"1.2.3",nativeBuildVersion:"1"}))
	mock.module("expo-updates",()=>({updateId:null}))
	mock.module("./deviceTelemetry",()=>({deviceTelemetry:{platform:"mobile",browserPlatform:"ios",deviceModel:"iPhone 16 Pro",osVersion:"18.2",appVersion:"1.2.3",appBuild:"42"}}))
	mock.module("@carlnotes/client/apiClient",()=>({showClientError:()=>{}}))

	// capture the monitoring hooks and anonymous events in memory
	mock.module("@sentry/react-native",()=>({reactNavigationIntegration:()=>({}),init:options=>sentry=options}))
	mock.module("posthog-react-native",()=>({default:class{
		constructor(_,options){this.options=options}
		capture(event,properties){sent.push(this.options.before_send({event,properties:{...properties,deviceModel:"private",osVersion:"private",appBuild:"private",$device_name:"private",$set:{email:"private"},query:"private"}}))}
		screen(path){this.capture("$screen",{$screen_name:path})}
	}}))

	// send a private page view and an empty search through both clients
	const api=await import("./visitAnalytics")
	const monitoring=await import("./monitoring")
	monitoring.startMonitoring()
	api.captureVisit("/topics/private/private")
	api.captureVisitEvent("visit_search_run",{query:"private",resultCount:0})

	// try a dismissal and an error before the successful share
	const {shareText}=await import("./components/share/shareSheet")
	for(share of ["dismissed","error","sent"]){
		shareText({text:"private",fileName:"private"})
		await Bun.sleep(1)
	}

	// press the result row through the native visit sender
	const {useSearchResult}=await import("@carlnotes/core/hooks/useSearchResult")
	useSearchResult("topic",2).onPress()

	// pass a fault with private fields through the outgoing hooks
	const fault={transaction:"/topics/private/private",request:{url:"https://carlnotes.com/private"},user:{email:"private"},extra:{input:"private"},spans:[{description:"select private",data:{args:"private"}}]}
	console.log(JSON.stringify({sent,error:sentry.beforeSend(structuredClone(fault)),trace:sentry.beforeSendTransaction(fault),trusted:sentry.tracePropagationTargets[0].test("https://carlnotes.com/api/topics"),external:sentry.tracePropagationTargets[0].test("https://external.org/api/topics")}))
	`,
		],
		{
			cwd: import.meta.dir,
			env: { PATH: process.env.PATH, EXPO_PUBLIC_POSTHOG_KEY: "fixture", EXPO_PUBLIC_SENTRY_DSN: "fixture" },
		},
	)

	// check the screen, search and completed share
	expect(nativeTelemetryProbeResult.exitCode).toBe(0)
	const nativeTelemetryReport = JSON.parse(nativeTelemetryProbeResult.stdout.toString())
	expect(nativeTelemetryReport.sent).toHaveLength(4)
	expect(nativeTelemetryReport.sent[1].properties).toMatchObject({
		resultCount: 0,
		$process_person_profile: false,
		browserPlatform: "ios",
		deviceModel: "iPhone 16 Pro",
		osVersion: "18.2",
		appVersion: "1.2.3",
		appBuild: "42",
	})
	expect(nativeTelemetryReport.sent[2]).toMatchObject({
		event: "visit_fix_prompt_exported",
		properties: { action: "share" },
	})

	// count a selection with its kind and rank alone
	expect(nativeTelemetryReport.sent[3]).toMatchObject({
		event: "visit_search_result_opened",
		properties: { kind: "topic", rank: 2 },
	})

	// restrict trace headers and remove the private markers
	expect(nativeTelemetryReport.trusted).toBe(true)
	expect(nativeTelemetryReport.external).toBe(false)
	expect(JSON.stringify(nativeTelemetryReport)).not.toContain("private")
})

test("Apple sign-in distinguishes dismissal and success from a failed sheet or exchange", () => {
	// run the actual adapter with the native sheet and auth service replaced
	const mobileTelemetryProbeResult = Bun.spawnSync(
		[
			process.execPath,
			"-e",
			`
	import {mock} from "bun:test"
	let scenario="cancel"
	mock.module("expo-crypto",()=>({
		CryptoDigestAlgorithm:{SHA256:"sha256"},
		randomUUID(){if(scenario==="nonce")throw Error("private");return "fixture"},
		digestStringAsync:async()=>"hash"
	}))

	// dismiss the sheet or return a synthetic identity
	mock.module("expo-apple-authentication",()=>({
		AppleAuthenticationScope:{FULL_NAME:0,EMAIL:1},
		async signInAsync(){
			if(scenario==="cancel")throw {code:"ERR_REQUEST_CANCELED"}
			return {identityToken:"private"}
		}
	}))

	// reject one token and accept the other
	mock.module("./authClient",()=>({mobileAuthClient:{signIn:{social:async()=>({error:scenario==="reject"})}}}))
	const {signInWithAppleSheet}=await import("./appleSignIn")
	const errors=[]
	for(scenario of ["cancel","nonce","reject","success"]){
		errors.push(Boolean(await signInWithAppleSheet()))
	}
	console.log(JSON.stringify(errors))
	`,
		],
		{ cwd: import.meta.dir, env: { PATH: process.env.PATH } },
	)

	// expose only failure states to the sign-in screen
	expect(mobileTelemetryProbeResult.exitCode).toBe(0)
	expect(JSON.parse(mobileTelemetryProbeResult.stdout.toString())).toEqual([false, true, true, false])
	expect(mobileTelemetryProbeResult.stderr.toString()).not.toContain("private")
})

// check which Rust files a subject reads: the files that hold its operations, the files that draw a page or a screen, and
// the file of a credential with the files that can log it
import { expect, test } from "bun:test"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { inspectionSubjectPaths } from "./inspectionScopes"
import { planInspectionSubjectSessions } from "./inspectionSubjectSessions"
import { readTestMap, runTestSecurityChecks } from "./sourceReadTestFixtures"

test("Rust operations keep their files in scope under the names that only Rust gives them", () => {
	const operationsBySubject: [InspectionSubject, string][] = [
		["databaseQueries", 'redis::cmd("GET").arg(id)'],
		["databaseQueries", "PgPoolOptions::new().connect_lazy(url)"],
		["aiCalls", "async_openai::Client::new()"],
		["capacityAndDeploys", "axum::serve(listener, app).with_graceful_shutdown(stop())"],
		["concurrencyAndJobs", "stream.map(read).buffer_unordered(500)"],
		["concurrencyAndJobs", "tokio::select! { _ = stop.recv() => {} }"],
		["injection", 'Command::new("ls").output()'],
		["injection", "tokio::fs::write(name, body)"],
		["cryptography", "Aes256Gcm::new_from_slice(key)"],
		["configuration", "Client::builder().danger_accept_invalid_certs(true)"],
	]
	for (const [inspectionSubject, operation] of operationsBySubject) {
		// the same words in another language's file change no scope
		const sourceText = `fn run() {\n    ${operation};\n}\n`
		const snapshotFiles = new Map([
			["src/run.rs", sourceText],
			["src/run.swift", sourceText],
			["src/total.rs", "fn total(items: &[i64]) -> i64 {\n    items.iter().sum()\n}\n"],
		])
		const subjectPaths = inspectionSubjectPaths({
			subject: inspectionSubject,
			files: snapshotFiles,
			map: readTestMap(snapshotFiles),
		})
		expect({ operation, subjectPaths: [...subjectPaths] }).toEqual({ operation, subjectPaths: ["src/run.rs"] })
	}
})

test("a Rust backend with no screen code has no frontend file, no session and no grade for the frontend", () => {
	// each file sits in a folder named web, client or view, or uses a word that frontend code also uses
	const snapshotFiles = new Map([
		["src/web/orders.rs", "use axum::Json;\npub async fn list() -> Json<Vec<u32>> {\n    Json(vec![])\n}\n"],
		["src/client/stock.rs", "pub async fn stock(id: u32) -> u32 {\n    id\n}\n"],
		["src/view/report.rs", "pub fn report(total: u32) -> String {\n    total.to_string()\n}\n"],
		["src/mail.rs", "pub fn is_changed(html: &str, view: &str) -> bool {\n    view!=html\n}\n"],
		["src/cache.rs", "pub static LIMIT: Lazy<u32> = Lazy::new(|| 5);\n"],
		[
			"src/search.rs",
			"// Unlike leptos::view!, this draws nothing.\npub fn index(document: &Document, window: u32) {}\n",
		],
		["crates/web/Cargo.toml", '[package]\nname = "web"\nversion = "0.1.0"\n'],
		["crates/web/Dockerfile", "FROM rust:1.90\n"],
		["crates/client/settings.yaml", "port: 80\n"],
		["crates/client/order.proto", 'syntax = "proto3";\n'],
		["crates/web/orders.sql", "SELECT id FROM orders\n"],
		["crates/web/start.sh", "exec web\n"],
	])
	const findingPass = toFreshInspectionFindingPass(100)
	const { scopes: scopePathsBySubject, inspectionSubjects } = planInspectionSubjectSessions({
		pass: findingPass,
		roster: ["hotPathIo", "frontendRenderingAndBundle"],
		map: readTestMap(snapshotFiles),
		snapshotFiles,
		scoped: true,
		mode: "full",
		inspectionFindingCandidatesBySubject: new Map(),
	})
	// the report card gives no grade to a subject with no evidence
	expect(scopePathsBySubject.get("frontendRenderingAndBundle")).toEqual([])
	expect(inspectionSubjects).toEqual(["hotPathIo"])
	expect(findingPass.usage.bySubject?.frontendRenderingAndBundle?.coverage).toBe("noEvidence")
})

test.each<[string, string]>([
	["src/app.rs", "use leptos::prelude::*;\n"],
	["src/routes.rs", "use yew_router::prelude::*;\n"],
	["src/home.rs", "use dioxus::prelude::*;\n"],
	["src/clock.rs", "#[wasm_bindgen::prelude::wasm_bindgen(start)]\npub fn start() {}\n"],
	["src/page.rs", 'pub fn page() -> maud::Markup {\n    maud::html! { h1 { "Orders" } }\n}\n'],
	["src/window.rs", "impl eframe::App for Orders {}\n"],
	["src/orders.rs", "use super::*;\npub fn Orders() -> impl IntoView {\n    view! { <ul></ul> }\n}\n"],
	["src/parcel.rs", "use crate::prelude::*;\npub fn Parcel() -> Element {\n    rsx! { p {} }\n}\n"],
])(
	"a Rust file joins the frontend files by the library or the macro that draws its page or screen: %s",
	(filePath, sourceText) => {
		// the style sheet counts by its ending, the manifest counts beside it, and the handler draws nothing
		const snapshotFiles = new Map([
			[filePath, sourceText],
			["web/orders.css", "h1 { margin: 0 }\n"],
			["web/Cargo.toml", '[package]\nname = "web"\n'],
			["web/orders.rs", "use axum::Json;\npub async fn list() {}\n"],
		])
		const frontendPaths = inspectionSubjectPaths({
			subject: "frontendRenderingAndBundle",
			files: snapshotFiles,
			map: readTestMap(snapshotFiles),
			candidates: [],
		})
		expect(frontendPaths).toEqual(new Set([filePath, "web/orders.css", "web/Cargo.toml"]))
	},
)

test("a credential narrows a Rust repository to its file and to the files that can log it", async () => {
	const snapshotFiles = new Map([
		["src/keys.rs", 'pub const API_KEY: &str = "sk-live-Q7vR2mT9xW4kB8nL3pZ6";\n'],
		["src/run.rs", 'pub fn run(value: &str) {\n    println!("value {value}");\n}\n'],
		["src/total.rs", "pub fn total(items: &[i64]) -> i64 {\n    items.iter().sum()\n}\n"],
	])
	const secretCandidates = (await runTestSecurityChecks(snapshotFiles)).filter(({ subject }) => subject === "secrets")
	const subjectPaths = inspectionSubjectPaths({
		subject: "secrets",
		files: snapshotFiles,
		map: readTestMap(snapshotFiles),
		candidates: secretCandidates,
	})
	expect(subjectPaths).toEqual(new Set(["src/keys.rs", "src/run.rs"]))
})

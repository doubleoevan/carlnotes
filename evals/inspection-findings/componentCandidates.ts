// Check both app trees and npm evidence before the first paid call.
import { toInspectionReadNeighbors } from "@carlnotes/pipeline/inspections/inspectionReadNeighbors"
import { toStoredInspectionMap } from "@carlnotes/pipeline/inspections/inspectionRepositoryMap"
import { readDependencies } from "@carlnotes/pipeline/inspections/packageDependencies"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { fixtureReadPlan } from "./inspectionEvalPolicy"
import { loadNamedFixture } from "./inspectionFixtures"
import { checkLabelledCandidates, type ExpectedCandidate } from "./labelledCandidates"
import { readStackFixture } from "./techStackFixtures"

const subject = "frontendRenderingAndBundle"
const ticketCandidates = new Map<string, ExpectedCandidate>([
	["watch", [subject, "unboundedRead", 6]],
	["nPlusOneQuery", [subject, "loopQuery", 7]],
	["useSchedule", [subject, "blockingRequest", 7]],
])
const loanCandidates = new Map<string, ExpectedCandidate>([
	["onMount", [subject, "blockingRequest", 7]],
	["nPlusOneQuery", [subject, "loopQuery", 8]],
	["load", [subject, "blockingRequest", 4]],
])

// Use fresh snapshot objects for each kind. Keep these controls out of paid model input.
async function checkOtherKinds(files: Map<string, string>, isVue: boolean): Promise<void> {
	const componentPath = isVue ? "pages/Evidence.vue" : "src/routes/evidence/+page.svelte"
	const markup = isVue ? '<template><div v-html="html"/><p>{{html}}</p></template>' : "{@html html}<p>{html}</p>"
	const script = isVue ? "<script setup>" : "<script>"
	const qualityFiles = new Map(files)
	qualityFiles.set(componentPath, `${script}\nfunction slow(){\n${"work()\n".repeat(190)}}\n</script>\n${markup}`)
	// Require the function to start at its original component line.
	const qualityRead = await readSnapshotSource({ snapshotFiles: qualityFiles, inspectionKind: "quality" })
	if (
		!qualityRead.candidates.some(
			(lead) => lead.path === componentPath && lead.checkName === "functionStructure" && lead.line === 2,
		)
	) {
		throw new Error("Missing component structure evidence")
	}

	// Contrast a changing raw value with an escaped value and a sanitized expression.
	const securityFiles = new Map(files)
	securityFiles.set(componentPath, `${script}const html = input</script>\n${markup}`)
	const rawHtmlLines = async (): Promise<number[]> =>
		(await readSnapshotSource({ snapshotFiles: new Map(securityFiles), inspectionKind: "security" })).candidates
			.filter((lead) => lead.path === componentPath && lead.checkName === "rawHtml")
			.map((lead) => lead.line)
	// Verify that sanitization clears just this raw value.
	const unsafeHtmlLines = await rawHtmlLines()
	securityFiles.set(componentPath, `${script}const html = DOMPurify.sanitize(input)</script>\n${markup}`)
	if (unsafeHtmlLines.length !== 1 || unsafeHtmlLines[0] !== 2 || (await rawHtmlLines()).length) {
		throw Error("Unexpected raw HTML evidence")
	}
}

// Exercise the SvelteKit loader and page as separate callers of a changed library module.
async function checkLoaderCallers(files: Map<string, string>): Promise<void> {
	const snapshotFiles = new Map(files)
	const helperPath = "src/lib/available.ts"
	const loaderPath = "src/routes/+page.ts"
	snapshotFiles.set(helperPath, "export function available(){return true}")
	snapshotFiles.set(
		loaderPath,
		"import {available} from '$lib/available';export function load(){return {open:available()}}",
	)
	const { map } = await readSnapshotSource({ snapshotFiles, inspectionKind: "performance" })
	const neighbors = toInspectionReadNeighbors({
		previousMap: toStoredInspectionMap(map),
		currentMap: map,
		seedPaths: [helperPath],
	})
	if (!neighbors.has(loaderPath) || !neighbors.has("src/routes/+page.svelte")) {
		throw Error("Missing SvelteKit helper callers")
	}
}

/**
 * Checks the component candidates, controls, incremental callers and original package sites.
 */
export async function checkComponentCandidates(changedFiles?: Map<string, string>): Promise<void> {
	// Require the original lines, clean controls and both implicit page callers.
	for (const [name, expectedCandidates, cleanSymbolCount, page] of [
		["event-tickets", ticketCandidates, 2, "pages/venues.vue"],
		["library-loans", loanCandidates, 3, "src/routes/+page.svelte"],
	] as const) {
		const fixture = await loadNamedFixture(name)
		for (const [path, text] of changedFiles ?? []) {
			if (fixture.snapshotFiles.has(path)) {
				// Apply only the supplied fixture overrides.
				fixture.snapshotFiles.set(path, text)
			}
		}
		await checkLabelledCandidates(fixture, { shortFixtureName: name, cleanSymbolCount, expectedCandidates })
		await checkOtherKinds(fixture.snapshotFiles, name === "event-tickets")
		if (name === "library-loans") {
			await checkLoaderCallers(fixture.snapshotFiles)
		}
		// Confirm the page follows the changed helper.
		const pair = await fixtureReadPlan(name, fixture.snapshotFiles, "performance")
		if (!pair.decision.paths.includes(page)) {
			throw new Error(`Missing incremental caller ${page}`)
		}
	}

	// Keep the original package use and check the additional template line.
	const { files } = await readStackFixture("tech-stack")
	const snapshotFiles = new Map(Object.entries(files))
	const read = await readSnapshotSource({ snapshotFiles, inspectionKind: "upgrades" })
	const { dependencies } = readDependencies(snapshotFiles, read)
	const sites = dependencies.find((item) => item.packageName === "page-kit")?.packageCallSites
	const locations = sites?.map((site) => [site.filePath, site.api, site.line])
	// Check the package API and both exact locations.
	if (
		JSON.stringify(locations) !==
		JSON.stringify([
			["src/page-kit.ts", "page", 2],
			["src/views/Preview.vue", "page", 5],
		])
	) {
		throw new Error("Missing page-kit uses")
	}
}

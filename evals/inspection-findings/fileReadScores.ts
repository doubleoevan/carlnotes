import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	evidenceDigest,
	type FileInput,
	type FileRange,
	type InspectionFileNote,
} from "@carlnotes/pipeline/inspections/inspectionFileNotes"
import type { LocatedLead } from "@carlnotes/pipeline/inspections/inspectionLeads"
import { previewInspectionLeads as fixtureLeads } from "@carlnotes/pipeline/inspections/previewInspectionLeads"

export { fixtureLeads }

import type { InspectionSourceRead } from "@carlnotes/pipeline/inspections/inspectionSourceRead"
import { readSymbolRanges } from "@carlnotes/pipeline/inspections/inspectionSymbolRanges"
import type { InspectionFixtureLabels } from "./inspectionFixtures"
import evidence from "./readPlantEvidence.json"

type Plant = InspectionFixtureLabels["plantedFindings"][number]
type Site = Pick<LocatedLead, "kind" | "findingType" | "path" | "symbol" | "line">
type Fixture = {
	name: string
	inspectionKind: InspectionKind
	inputs: FileInput[]
	source: InspectionSourceRead
	snapshotFiles: Map<string, string>
	labels: InspectionFixtureLabels
}

// Require a unique classification tied to the original fixture, fingerprint and line.
const proofs = new Map(evidence.map((plant) => [plant.fingerprint, plant]))
if (proofs.size !== 103 || evidence.length !== 103) {
	throw Error("Expected 103 distinct read labels")
}

export function scorePlant(
	fixture: Pick<Fixture, "name" | "inputs" | "inspectionKind">,
	plant: Plant,
	read: Site[],
	delivered: Site[],
) {
	const proof = proofs.get(plant.fingerprint)
	const { filePath, symbolName, findingType } = plant
	const input = fixture.inputs.find((item) => item.path === filePath)
	// Reject changed labels and empty proof lines before counting either score.
	if (
		!proof ||
		proof.fixture !== fixture.name ||
		proof.filePath !== filePath ||
		proof.symbolName !== symbolName ||
		proof.findingType !== findingType ||
		// Require a nonempty proof at a real line.
		!proof.proof.trim() ||
		!input?.text.split("\n")[proof.line - 1]?.trim() ||
		!["visible in its own file", "needs other files"].includes(proof.visibility)
	) {
		throw Error(`Missing or stale plant evidence for ${fixture.name} ${filePath} ${symbolName}`)
	}
	// Preserve the exact type for whole files and the original range check for named declarations.
	const module = symbolName === "<module>"
	const ranges = readSymbolRanges({ mapFile: input.file, symbolName })
	const matchesPlant = (item: Site) =>
		item.kind === fixture.inspectionKind &&
		item.path === filePath &&
		item.findingType === findingType &&
		(module || ranges.some((range) => item.line >= range.startLine && item.line <= range.endLine))
	// Count a change only when the prior module check rejected every matching site.
	const locations = read.filter(matchesPlant)
	const changed =
		module &&
		locations.length > 0 &&
		locations.every((item) =>
			input.file.symbols.some(
				(symbol) =>
					["method", "function"].includes(symbol.kind) && symbol.line <= item.line && symbol.endLine >= item.line,
			),
		)
	return {
		filePath,
		symbolName,
		findingType,
		visible: proof.visibility === "visible in its own file",
		read: locations.length > 0,
		delivered: delivered.some(matchesPlant),
		changed,
		placements: module ? locations.map(({ line, symbol }) => ({ line, symbol })) : undefined,
	}
}

export async function scoreFileRead(
	fixture: Fixture,
	results: Map<FileInput, InspectionFileNote>,
	target: FileInput[],
) {
	const notes = new Map(
		target.flatMap((input) => {
			const note = results.get(input)
			return note ? [[input.path, note] as const] : []
		}),
	)
	const read = [...notes].flatMap(([path, note]) => note.leads.map((lead) => ({ ...lead, path })))
	const delivered = await fixtureLeads(fixture, notes)
	const rows = fixture.labels.plantedFindings.map((plant) => scorePlant(fixture, plant, read, delivered))
	// Require a raw Swift lead even where proving it needs the calling file.
	const visiblePlants = fixture.name === "harbor-orders" ? rows : rows.filter((score) => score.visible)
	// Keep read misses independent of map rescues.
	return {
		local: visiblePlants.length,
		readHits: visiblePlants.filter((score) => score.read).length,
		deliveredHits: rows.filter((score) => score.delivered).length,
		moduleChanges: rows.filter((score) => score.changed).length,
		placements: rows
			.filter((score) => score.placements)
			.map(({ filePath, findingType, placements, changed }) => ({ filePath, findingType, placements, changed })),
		readMisses: visiblePlants.filter((score) => !score.read),
		deliveryMisses: rows.filter((score) => !score.delivered),
	}
}

// Bind parsed evidence to its decoder as well as the exact source and request identity.
export function readEvidenceKey(
	reader: string,
	identity: string,
	revision: string,
	name: string,
	mixed: boolean,
	hints: boolean,
	batch: FileRange[],
): string {
	return evidenceDigest([
		"note-decoder-2",
		reader,
		identity,
		revision,
		name,
		mixed,
		hints,
		batch.map((range) => [range.input.digest, range.start, range.bytes]),
	])
}

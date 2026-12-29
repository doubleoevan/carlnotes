import type { InspectionFindingType } from "@carlnotes/contracts/inspectionKinds"
import type { InspectionFileNote, InspectionLead } from "./inspectionFileNotes"
import type { CitedSite } from "./inspectionFindingReports"
import type { InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { routeHandlers } from "./mappedCalls"

// Move the reader's observation to the bound handler. Retain the original registration as evidence.
export function registeredHandler(
	lead: InspectionLead,
	file: InspectionRepositoryMapFile | undefined,
	snapshot: Map<string, string>,
): InspectionLead | undefined {
	if (lead.symbol !== "<module>" || lead.subject !== "accessControl" || !file?.routes.includes(lead.line)) {
		return
	}
	// Resolve only a unique local declaration.
	const registration = snapshot.get(file.path)?.split("\n")[lead.line - 1]
	const line = registration && routeHandlers(file)(registration)
	const symbol = file.symbols.find((row) => row.line === line && row.kind === "function")
	return symbol ? { ...lead, symbol: symbol.name, line: symbol.line } : undefined
}

export function linkSourceComments(
	snapshot: Map<string, string>,
	notes: Map<string, InspectionFileNote>,
	link: (site: CitedSite, type: InspectionFindingType, reason: string, peers: CitedSite[]) => void,
): void {
	// Preserve the original lead and separately test the contract for a misleading source comment.
	for (const [path, note] of notes) {
		for (const item of note.leads) {
			if (
				item.kind === "quality" &&
				item.findingType === "staleDocumentation" &&
				/^(?:\s*)(?:\/\/|\/\*|\*|#|--)/.test(snapshot.get(path)?.split("\n")[item.line - 1] ?? "")
			) {
				// Check the naming contract without deleting the documentation lead.
				link({ path, line: item.line }, "moduleNamingAndComments", "source comment", [])
			}
		}
	}
}

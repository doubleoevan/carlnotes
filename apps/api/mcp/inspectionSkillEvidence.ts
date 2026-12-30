import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import type { InspectionSkillEntry } from "@carlnotes/contracts/inspectionSkills"

type Fence = (text: string) => string

// Quote all public advice in the same untrusted boundary as the caller's repository text.
export function fencedSkill(entry: InspectionSkillEntry, fence: Fence): InspectionSkillEntry {
	return {
		...entry,
		id: fence(entry.id),
		skillName: fence(entry.skillName),
		packageName: fence(entry.packageName),
		source: fence(entry.source),
		api: fence(entry.api),
		why: fence(entry.why),
		fix: fence(entry.fix),
		range: fence(entry.range),
	}
}

export function fencedMigrationEntries(
	entries: InspectionPackageChange["migrationEntries"],
	fence: Fence,
): InspectionPackageChange["migrationEntries"] {
	return entries?.map((entry) => ({
		...entry,
		...fencedSkill(entry, fence),
		sites: entry.sites.map((site) => ({
			...site,
			filePath: fence(site.filePath),
			symbolName: fence(site.symbolName),
			api: fence(site.api),
		})),
	}))
}

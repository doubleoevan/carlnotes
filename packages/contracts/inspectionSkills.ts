import { z } from "zod"

// Keep the version and public commit as they were when the Inspection ran.
export const inspectionSkill = z.object({
	registry: z.string(),
	packageName: z.string(),
	installedPackageVersion: z.string(),
	skillName: z.string(),
	skillTopicId: z.string(),
	skillTopicUrl: z.url().optional(),
	commit: z.string(),
})
export type InspectionSkill = z.infer<typeof inspectionSkill>

// Store only public advice. Neither check programs nor file text belong in a reference.
export const inspectionSkillEntry = inspectionSkill.extend({
	id: z.string(),
	revision: z.string(),
	migrationTarget: z.string().optional(),
	api: z.string(),
	range: z.string(),
	source: z.url({ protocol: /^https$/ }),
	why: z.string(),
	fix: z.string(),
})
export type InspectionSkillEntry = z.infer<typeof inspectionSkillEntry>

export type InspectionSkillUse = {
	skills: InspectionSkill[]
	entries?: InspectionSkillEntry[]
	unknownVersions: number
	incomplete?: boolean
	// Keep recoverable data private to the pipeline.
	partialAnswers?: Record<string, unknown>
}

// Preserve independently checked remedies when multiple subjects describe the same issue.
export function mergeSkillEntries(first?: InspectionSkillEntry[], second?: InspectionSkillEntry[]) {
	if (!second?.length) {
		return first
	}
	const entries = [...(first ?? [])]
	for (const entry of second) {
		// Retain distinct installed versions and migration targets.
		if (
			!entries.some(
				(prior) =>
					prior.revision === entry.revision &&
					prior.installedPackageVersion === entry.installedPackageVersion &&
					prior.migrationTarget === entry.migrationTarget &&
					prior.skillTopicId === entry.skillTopicId,
			)
		) {
			// Keep the first verified contribution for this binding.
			entries.push(entry)
		}
	}
	return entries
}

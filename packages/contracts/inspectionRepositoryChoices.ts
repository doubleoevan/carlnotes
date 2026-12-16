import { z } from "zod"
export const repositoryPriorities = z
	.array(z.number().int().positive())
	.max(1000)
	.refine((repositoryIds) => new Set(repositoryIds).size === repositoryIds.length)
export const inspectionRepositoryChoices = z.object({
	limit: z.number().int().nonnegative(),
	repositories: z.array(z.object({ id: z.number().int(), name: z.string(), priority: z.number().nullable() })),
})
export type InspectionRepositoryChoices = z.infer<typeof inspectionRepositoryChoices>
/** A smaller plan admits only the owner's explicit choices. Missing priority leaves that slot unused. */
export function isActiveRepository({ repositories, limit }: InspectionRepositoryChoices, id: number): boolean {
	// find the requested repository
	const row = repositories.find((repository) => repository.id === id)
	if (!row) {
		return false
	}
	// accept every repository within the limit
	if (repositories.length <= limit) {
		return true
	}
	// require a unique priority in the active range
	const rank = row.priority
	return (
		rank !== null &&
		rank >= 1 &&
		rank <= limit &&
		repositories.filter((repository) => repository.priority === rank).length === 1
	)
}

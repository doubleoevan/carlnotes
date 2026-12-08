import { expect, test } from "bun:test"
import { isActiveRepository, repositoryPriorities } from "./inspectionRepositoryChoices"

test("capacity follows the actual subscription and never guesses an owner's choice", () => {
	const repositories = [1, 2, 3].map((id) => ({ id, name: String(id), priority: null }))
	expect(repositories.filter((r) => isActiveRepository({ repositories, limit: 1 }, r.id))).toHaveLength(0)
	const choices = repositories.map((repo) => ({ ...repo, priority: 4 - repo.id }))
	expect(choices.filter((r) => isActiveRepository({ repositories: choices, limit: 1 }, r.id)).map((r) => r.id)).toEqual(
		[3],
	)
	expect(choices.every((r) => isActiveRepository({ repositories: choices, limit: 3 }, r.id))).toBe(true)
	expect(repositoryPriorities.safeParse([1, 1]).success).toBe(false)
	expect(isActiveRepository({ repositories: choices, limit: 0 }, 3)).toBe(false)
})

import { afterEach, beforeEach, expect, test } from "bun:test"
import { skillRegistryIds } from "@carlnotes/contracts/packageSkills"
import { type GitHubRequestStub, stubGitHubRequests } from "./githubRequestTestFixtures"
import { readRegistrySizes } from "./readRegistrySizes"

let gitHubRequests: GitHubRequestStub

beforeEach(() => {
	gitHubRequests = stubGitHubRequests()
})

afterEach(() => {
	gitHubRequests.restoreGitHubRequests()
})

function stubRegistrySizes(registrySizes: Record<string, number>): void {
	const registrySearches = Object.fromEntries(
		Object.entries(registrySizes).map(([packageRegistry, repositoryCount]) => [packageRegistry, { repositoryCount }]),
	)
	gitHubRequests.fetchSpy.mockImplementation(async () => Response.json({ data: registrySearches }))
}

const allRegistrySizes: Record<string, number> = Object.fromEntries(
	skillRegistryIds.map((packageRegistry, registryIndex) => [packageRegistry, 1000 + registryIndex]),
)

test("one request reads the size of every registry", async () => {
	stubRegistrySizes(allRegistrySizes)
	const registrySizes: Record<string, number> = await readRegistrySizes(new Date("2026-12-31T08:00:00Z"))
	expect(registrySizes).toEqual(allRegistrySizes)
	expect(gitHubRequests.fetchSpy).toHaveBeenCalledTimes(1)

	// the active repositories of all languages of a registry count together
	const { query: requestQuery } = JSON.parse(String(gitHubRequests.fetchSpy.mock.calls[0]?.[1]?.body))
	expect(requestQuery).toContain(
		'npm: search(query: "language:JavaScript language:TypeScript language:Vue language:Svelte stars:>=10 pushed:>=2025-12-31"',
	)
	expect(requestQuery).toContain('nuget: search(query: "language:C# stars:>=10')
})

test("a missing or empty size is an error", async () => {
	const { swift: swiftSize, ...otherRegistrySizes } = allRegistrySizes
	for (const registrySizes of [otherRegistrySizes, { ...allRegistrySizes, swift: 0 }]) {
		stubRegistrySizes(registrySizes)
		await expect(readRegistrySizes(new Date())).rejects.toThrow()
	}
})

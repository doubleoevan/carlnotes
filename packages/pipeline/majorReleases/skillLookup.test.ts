import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRegistries, stubRegistries } from "./majorReleaseTestFixtures"
import { createSkillLookup, SKILLS_ARCHIVE_URL } from "./skillLookup"

afterEach(() => {
	restoreConnectionPool()
	restoreRegistries()
})

test("a public Skill Topic counts, and a folder counts for a package that never had a Skill Topic", async () => {
	// each row has a package and the visibility of its Skill Topic. the visibility is null after the Topic is deleted
	stubConnectionPool(() => [
		["hono", "public"],
		["zod", null],
		["go:github.com/acme/kettle/v2", "public"],
	])
	const registryStub = stubRegistries({}, { skillFolderNames: ["zod", "python-django"] })
	const hasSkill = await createSkillLookup()
	expect(hasSkill("hono")).toBe(true)
	expect(hasSkill("pypi:django")).toBe(true)
	expect(hasSkill("django")).toBe(false)

	// a deleted Skill can still have its folder
	expect(hasSkill("zod")).toBe(false)

	// all major versions of a Go module are one package
	expect(hasSkill("go:github.com/acme/kettle/v3")).toBe(true)
	expect(hasSkill("go:github.com/acme/teapot/v3")).toBe(false)

	// the archive is public, so the request has no token
	expect(registryStub.requestedUrls).toEqual([SKILLS_ARCHIVE_URL])
	expect(registryStub.requestHeaders[0]?.has("Authorization")).toBe(false)
})

test("the folder of an earlier major version of a Go module counts", async () => {
	stubConnectionPool(() => [])
	stubRegistries({}, { skillFolderNames: ["go-github-com-redis-go-redis-v9-1vj84pk"] })
	const hasSkill = await createSkillLookup()
	expect(hasSkill("go:github.com/redis/go-redis/v9")).toBe(true)
	expect(hasSkill("go:github.com/redis/go-redis/v10")).toBe(true)
	expect(hasSkill("go:github.com/redis/go-redis/v8")).toBe(false)
})

test("an archive that can't be read or has no Skill is an error", async () => {
	stubConnectionPool(() => [])
	const registryStub = stubRegistries({}, { skillFolderNames: null })
	await expect(createSkillLookup()).rejects.toThrow("returned 503")
	expect(registryStub.requestedUrls).toHaveLength(3)
	stubRegistries({}, { skillFolderNames: [] })
	await expect(createSkillLookup()).rejects.toThrow("no Skill")
})

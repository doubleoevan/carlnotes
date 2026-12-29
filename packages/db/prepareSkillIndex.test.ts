import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"
import { db } from "./index"
import { prepareSkillAssignmentIndex } from "./prepareSkillIndex"

afterEach(restoreConnectionPool)

test("let the migration create the assignment index on an empty installation", async () => {
	const queries = stubConnectionPool(() => [{ exists: false }])
	await prepareSkillAssignmentIndex(db)
	expect(queries).toHaveLength(1)
})

test("build the assignment index outside the migration and verify the resulting columns", async () => {
	const queries = stubConnectionPool(() => [{ exists: true, ready: true }])
	await prepareSkillAssignmentIndex(db)
	expect(queries).toHaveLength(3)
	expect(queries[1]?.text).toContain('create index concurrently if not exists "skill_extraction_assignment"')
	expect(queries[2]?.text).toContain("indisvalid and indisready")
})

test("refuse an invalid assignment index even when its name exists", async () => {
	stubConnectionPool(() => [{ exists: true, ready: false }])
	await expect(prepareSkillAssignmentIndex(db)).rejects.toThrow("Skill assignment index")
})

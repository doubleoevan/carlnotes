import { afterEach, expect, spyOn, test } from "bun:test"
import { type SkillRegistry, skillLanguageOptions, skillLanguages } from "@carlnotes/contracts/packageSkills"
import { updateTopicFieldsPayload } from "@carlnotes/contracts/topicPayloads"
import { db } from "@carlnotes/db"
import { restoreConnectionPool, stubConnectionPool, toTableRow } from "@carlnotes/db/connectionPoolStub"
import { loadAdminSkills, loadPublishedSkill, retireSkillEntry } from "@carlnotes/db/packageSkills"
import { packageSkills, skillEntries, skillPublications } from "@carlnotes/db/schema/packageSkills"
import { topics } from "@carlnotes/db/schema/topics"
import { queueSkillScan } from "@carlnotes/pipeline/packageSkills/extractSkillEntries"
import * as skillReleases from "@carlnotes/pipeline/packageSkills/skillPackageReleases"
import { canSetSkillVisibility, savePackageSkill, verifySkillSave } from "./packageSkill"

const npmAssignment = { registry: "npm", name: "hono" } as const
const payload = { visibility: "public", packageSkill: npmAssignment, expectedSkillVersion: 0 } as const
afterEach(restoreConnectionPool)

test("a forged package assignment is denied before contacting any registry", async () => {
	stubConnectionPool(() => [["user", "free", null]])
	for (const registry of Object.keys(skillLanguages) as SkillRegistry[]) {
		await expect(verifySkillSave("user", { ...payload, packageSkill: { registry, name: "demo" } })).rejects.toThrow(
			"Only an admin",
		)
	}
	await expect(verifySkillSave("user", { ...payload, packageSkill: null })).rejects.toThrow("Only an admin")
})

function editor(hasAssignment = false, duplicate = false, collision = false) {
	return stubConnectionPool(({ text }) => {
		if (text.includes('from "users"')) {
			return [["admin", "free", null]]
		}
		if (text.includes('from "topics"')) {
			return [
				toTableRow(topics, {
					id: "t",
					visibility: "public",
					skillVersion: 0,
					packageSkill: hasAssignment ? npmAssignment : null,
				}),
			]
		}
		// Simulate a concurrent assignment after the Topic row is locked.
		if (text.includes('from "package_skills"')) {
			if (collision) {
				return []
			}
			return [toTableRow(packageSkills, { name: "hono", generation: 1, topicId: duplicate ? "other" : null })]
		}
		// Leave unrelated queries empty.
		return []
	})
}
test("the shared form and the API save a Swift package by its full repository identity", async () => {
	const queries = editor()
	const packageSkill = { registry: "swift" as const, name: "https://github.com/Apple/Swift-Crypto.git" }
	const key = "swift:github.com/apple/swift-crypto"
	expect(skillLanguageOptions).toContainEqual({ value: "swift", label: "Swift" })
	// Keep this authorization check independent of GitHub availability.
	const lookup = spyOn(skillReleases, "readSkillPackage").mockResolvedValue({
		registry: "swift",
		name: "github.com/apple/swift-crypto",
		"dist-tags": { latest: "5.4.0" },
		versions: { "5.4.0": { version: "5.4.0" } },
	})
	try {
		// Verify the canonical key before saving the public assignment.
		await verifySkillSave("admin", { ...payload, packageSkill })
		expect(lookup).toHaveBeenCalledWith(key)
		await db.transaction((tx) => savePackageSkill(tx, "t", "admin", { ...payload, packageSkill }, true))
	} finally {
		lookup.mockRestore()
	}
	// Queue the same package whose folder the verifier will check.
	const insert = queries.find((query) => query.text.includes('insert into "package_skills"'))
	expect(insert?.values).toContain(key)
	expect(insert?.values).toContain("swift-apple-swift-crypto")
	expect(queries.some((query) => query.text.includes('insert into "skill_extractions"'))).toBeTrue()
})

test("refuse an existing folder even when the Swift package key is new", async () => {
	const queries = editor(false, false, true)
	const packageSkill = { registry: "swift" as const, name: "github.com/acme-kit/demo" }
	await expect(db.transaction((tx) => savePackageSkill(tx, "t", "a", { ...payload, packageSkill }))).rejects.toThrow(
		"Another package already uses this Skill folder.",
	)
	expect(queries.some((query) => query.text.includes('insert into "skill_extractions"'))).toBeFalse()
})

// Exercise both creation and later edits under the same authorization.
test("admin creates, converts and clears a public Topic", async () => {
	for (const create of [true, false]) {
		const queries = editor()
		await db.transaction((tx) => savePackageSkill(tx, "t", "a", payload, create))
		expect(queries.some((q) => q.text.includes('insert into "skill_extractions"'))).toBe(true)
		restoreConnectionPool()
	}
	// Clear the package assignment and request withdrawal.
	const queries = editor(true)
	await db.transaction((tx) => savePackageSkill(tx, "t", "a", { ...payload, packageSkill: null }))
	expect(queries.some((q) => q.text.includes('insert into "skill_publications"'))).toBe(true)
})
// Fail before overwriting someone else's package.
test("second assignment, stale edit and locked visibility are refused", async () => {
	editor(false, true)
	await expect(db.transaction((tx) => savePackageSkill(tx, "t", "a", payload))).rejects.toThrow("already has")
	await expect(
		db.transaction((tx) => savePackageSkill(tx, "t", "a", { ...payload, expectedSkillVersion: 3 })),
	).rejects.toThrow("Package changed")
	restoreConnectionPool()
	editor(true)
	await expect(db.transaction((tx) => savePackageSkill(tx, "t", "a", { visibility: "private" }))).rejects.toThrow(
		"Clear Package",
	)
})

test("chat cannot assign a package or hide a Skill, and ordinary edits leave it alone", async () => {
	const queries = editor(true)
	expect(updateTopicFieldsPayload.safeParse({ packageSkill: npmAssignment }).success).toBe(false)
	// Exercise the visibility guard shared by the editor and chat.
	await db.transaction(async (tx) => {
		expect(await canSetSkillVisibility(tx, "t", "invite")).toBe(false)
		expect(await canSetSkillVisibility(tx, "t", "public")).toBe(true)
		await savePackageSkill(tx, "t", "a", { visibility: "public" })
	})
	expect(queries.some((query) => query.text.includes('update "package_skills"'))).toBe(false)
})

test("a removed assignment queues nothing and a repeated Scan uses the same key", async () => {
	stubConnectionPool(() => [])
	expect(await queueSkillScan("s", "t", "hono")).toBeUndefined()
	restoreConnectionPool()
	// Simulate delivery of the completion twice.
	const queries = stubConnectionPool(({ text }) =>
		text.includes('from "package_skills"')
			? [toTableRow(packageSkills, { name: "hono", topicId: "t", generation: 1 })]
			: [],
	)
	// Reuse the receipt even on the second delivery.
	for (let attempt = 0; attempt < 2; attempt++) {
		expect(await queueSkillScan("s", "t", "hono")).toBe("scan:s")
	}
	expect(queries.filter((query) => query.text.includes("on conflict do nothing"))).toHaveLength(2)
})

test("Admin sees failed checks and waiting PRs and a stale retirement cannot hide a replacement", async () => {
	const digest = "a".repeat(64)
	stubConnectionPool(({ text }) => {
		if (text.includes('from "skill_entries"')) {
			return [
				["a", "hono", "json", digest, true, "Check failed at 5.0.6"],
				["a", "hono", "json", "b".repeat(64), false, "Check failed at 5.0.5"],
			]
		}
		// Keep the waiting PR distinct from the check failure.
		if (text.includes('from "skill_publications"')) {
			return [toTableRow(skillPublications, { name: "hono", pullRequest: 7, blocker: "Waiting for proof" })]
		}
		return []
	})
	// Show the reason on the right row without exposing a check.
	const rows = await loadAdminSkills()
	expect(rows[0]).toMatchObject({ pr: 7, digest: null, reason: "Waiting for proof" })
	expect(rows[1]).toMatchObject({ pr: null, digest, reason: "Check failed at 5.0.6" })
	// Historical failures remain visible without a second retirement target.
	expect(rows[2]).toMatchObject({ digest: null, reason: "Check failed at 5.0.5" })
	expect(rows[2]?.id).not.toBe(rows[1]?.id)
	expect(await retireSkillEntry("a", digest)).toBe(false)
})

test("retirement immediately removes the proof and schedules withdrawal", async () => {
	const queries = stubConnectionPool(({ text }) =>
		text.includes('update "skill_entries"') ? [toTableRow(skillEntries, { name: "hono", id: "a" })] : [],
	)
	// Require publication cleanup in the same transaction.
	expect(await retireSkillEntry("a", "a".repeat(64))).toBe(true)
	expect(queries.some(({ text }) => text.includes('"published"') && text.includes('"retired_at"'))).toBe(true)
	expect(queries.some(({ text }) => text.includes('insert into "skill_publications"'))).toBe(true)
})

test("a confirmed entry is readable without its executable check", async () => {
	const entry = {
		...npmAssignment,
		id: "adapter",
		api: "bun",
		range: ">=5.0.0 <6.0.0",
		checkedThrough: "5.0.6",
		changedAt: "5.0.0",
		lookFor: "Imports of hono/bun.",
		why: "The hono/bun subpath no longer resolves.",
		fix: "Use the separate Bun adapter.",
		kinds: ["upgrades"],
		source: "https://hono.dev/docs/upgrade",
		check: { mode: "import", path: "hono/bun" },
	}
	// Feed the same stored revision to the strict public response schema.
	stubConnectionPool(() => [[npmAssignment, entry, "a".repeat(40), "hono", "hono", "t", "b".repeat(64), new Date()]])
	const published = await loadPublishedSkill("t", "hono")
	expect(published?.entries[0]?.id).toBe("adapter")
	expect(published?.entries[0]).not.toHaveProperty("check")
	expect(published?.ranges).toEqual([entry.range])
})

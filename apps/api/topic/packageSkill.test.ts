import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { maxTopicFindingsOptions } from "@carlnotes/contracts/enums"
import { type SkillRegistry, skillLanguageOptions, skillLanguages } from "@carlnotes/contracts/packageSkills"
import { updateTopicFieldsPayload, updateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import { db } from "@carlnotes/db"
import { loadAdminSkills, retireSkillEntry } from "@carlnotes/db/adminSkills"
import { restoreConnectionPool, stubConnectionPool, toTableRow } from "@carlnotes/db/connectionPoolStub"
import * as dailySpendCutoffs from "@carlnotes/db/dailySpendCutoffs"
import { loadPublishedSkill } from "@carlnotes/db/packageSkills"
import { packageSkills, skillEntries } from "@carlnotes/db/schema/packageSkills"
import { topics } from "@carlnotes/db/schema/topics"
import { queueSkillScan } from "@carlnotes/pipeline/packageSkills/extractSkillEntries"
import * as skillReleases from "@carlnotes/pipeline/packageSkills/skillPackageReleases"
import * as skillExtractionStarts from "@carlnotes/pipeline/packageSkills/startSkillExtractions"
import * as publishedUncheckedImages from "@carlnotes/pipeline/publishedUncheckedImages"
import * as topicIndexing from "@carlnotes/pipeline/topicIndexing"
import * as monitoring from "@carlnotes/server/monitoring"
import * as authorization from "../authorization"
import { createTopic } from "./createTopic"
import { stubTopicCreate } from "./createTopicTestFixtures"
import * as packageSkill from "./packageSkill"
import { canSetSkillVisibility, savePackageSkill, startSkillGuide, verifySkillSave } from "./packageSkill"
import * as saveTopicGate from "./saveTopicGate"
import { updateTopic } from "./updateTopic"

const npmAssignment = { registry: "npm", name: "hono" } as const
const payload = { visibility: "public", packageSkill: npmAssignment, expectedSkillVersion: 0 } as const
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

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
		expect(queries.find((sentQuery) => sentQuery.text.startsWith('update "topics"'))?.values).toContain("skill")
		restoreConnectionPool()
	}
	// Clear the package assignment and request withdrawal.
	const queries = editor(true)
	await db.transaction((tx) => savePackageSkill(tx, "t", "a", { ...payload, packageSkill: null }))
	expect(queries.some((q) => q.text.includes('insert into "skill_publications"'))).toBe(true)
	expect(queries.find((sentQuery) => sentQuery.text.startsWith('update "topics"'))?.values).toContain("topic")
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

test("an Inspection and the Releases Topic take no package", async () => {
	for (const topicKind of ["inspection", "releases"] as const) {
		const topicRow = toTableRow(topics, { id: "t", visibility: "public", skillVersion: 0, topicKind })
		stubConnectionPool(({ text }) => (text.includes('from "users"') ? [["admin", "free", null]] : [topicRow]))

		// the check before the save refuses the package, and so does the save on the locked row
		const publicTopic = { id: "t", visibility: "public", topicKind } as typeof topics.$inferSelect
		await expect(verifySkillSave("admin", payload, publicTopic)).rejects.toThrow(
			"Choose a public Topic that can have a package.",
		)
		await expect(db.transaction((transaction) => savePackageSkill(transaction, "t", "a", payload))).rejects.toThrow(
			"Choose a public Topic that can have a package.",
		)
		restoreConnectionPool()
	}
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
		if (text.includes('from "skill_entries"') && text.includes("union all")) {
			return [
				["hono", "npm:hono", 1, "", "", "PR #7", "Waiting for proof", 7, null, 3],
				["hono", "npm:hono", 2, "a", digest, "json", "Check failed at 5.0.6", null, digest, 3],
				["hono", "npm:hono", 2, "a", "b".repeat(64), "json", "Check failed at 5.0.5", null, null, 3],
			]
		}
		return []
	})
	// Show the reason on the right row without exposing a check.
	const { skillRows: rows, skillRowCount } = await loadAdminSkills()
	expect(skillRowCount).toBe(3)
	expect(rows[0]).toMatchObject({ pr: 7, digest: null, reason: "Waiting for proof" })
	expect(rows[1]).toMatchObject({ pr: null, digest, reason: "Check failed at 5.0.6" })
	// Historical failures remain visible without a second retirement target.
	expect(rows[2]).toMatchObject({ digest: null, reason: "Check failed at 5.0.5" })
	expect(rows[2]?.id).not.toBe(rows[1]?.id)
	expect(await retireSkillEntry("a", digest)).toBe(false)
})

test("an empty Skills page retains the table total after a removal", async () => {
	// Return the count only when the requested offset leaves the page empty.
	stubConnectionPool(({ text }) => (text.startsWith("select count(*)::int") ? [[50]] : []))
	expect(await loadAdminSkills({ page: 1 })).toEqual({ skillRows: [], skillRowCount: 50, nextSkillCursor: null })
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

// record a save's commit and the start of its guide in the order that they happen
function recordSaveSteps(): string[] {
	// note each commit once the stubbed transaction ends
	const saveSteps: string[] = []
	const runStubbedTransaction = db.transaction
	db.transaction = (async (runTransaction: Parameters<typeof db.transaction>[0]) => {
		const transactionResult = await runStubbedTransaction(runTransaction)
		saveSteps.push("committed")
		return transactionResult
	}) as typeof db.transaction

	// note the start in place of a call to Temporal
	spyOn(skillExtractionStarts, "startSkillExtractions").mockImplementation(async (topicId) => {
		saveSteps.push(`started ${topicId}`)
	})
	return saveSteps
}

// a Topic as its editor saves it, with a package
const skillTopicPayload = updateTopicPayload.parse({
	name: "Hono",
	prompt: "hono",
	tags: [],
	frequency: "daily",
	scheduledTime: "09:00",
	scheduledDayOfWeek: "monday",
	visibility: "public",
	maxTopicFindings: 10,
	inviteEmails: [],
	sources: [],
	packageSkill: npmAssignment,
})

test("creating a Skill starts its guide after the commit", async () => {
	stubTopicCreate()
	spyOn(dailySpendCutoffs, "isFirstScanWaiting").mockResolvedValue(true)
	spyOn(packageSkill, "verifySkillSave").mockResolvedValue(undefined)
	spyOn(packageSkill, "savePackageSkill").mockResolvedValue(undefined)

	// the start comes after the rows are committed
	const saveSteps = recordSaveSteps()
	expect((await createTopic("user-1", skillTopicPayload, {} as never)).status).toBe("created")
	expect(saveSteps).toEqual(["committed", "started topic-2"])
})

test("a new Skill keeps the most Findings and an ordinary Topic ten, if the save names no number", async () => {
	spyOn(dailySpendCutoffs, "isFirstScanWaiting").mockResolvedValue(true)
	spyOn(packageSkill, "verifySkillSave").mockResolvedValue(undefined)
	spyOn(packageSkill, "savePackageSkill").mockResolvedValue(undefined)
	spyOn(skillExtractionStarts, "startSkillExtractions").mockResolvedValue(undefined)

	// save each kind without a max findings
	const { maxTopicFindings: _, packageSkill: payloadPackageSkill, ...topicPayload } = skillTopicPayload
	for (const [newTopicPayload, maxTopicFindings] of [
		[{ ...topicPayload, packageSkill: payloadPackageSkill }, Math.max(...maxTopicFindingsOptions)],
		[topicPayload, 10],
	] as const) {
		const sentQueries = stubTopicCreate()
		expect((await createTopic("user-1", newTopicPayload, {} as never)).status).toBe("created")
		const topicInsertQuery = sentQueries.find(({ text }) => text.startsWith('insert into "topics"'))
		expect(topicInsertQuery?.values).toContain(maxTopicFindings)
	}
})

test("adding a package to a Topic starts its guide after the commit", async () => {
	const topicRow = toTableRow(topics, { ...skillTopicPayload, id: "topic-1", ownerId: "user-1", packageSkill: null })
	stubConnectionPool(({ text }) => {
		if (text.startsWith('update "topics" set "frequency"')) {
			return [[1]]
		}
		return text.includes('from "topics"') ? [topicRow] : []
	})

	// the save passes its checks, and the steps after it do nothing
	spyOn(authorization, "isAllowed").mockImplementation(async (_userId, capability) => capability !== "topic:invite")
	spyOn(saveTopicGate, "toTopicSaveRejection").mockResolvedValue(null)
	spyOn(publishedUncheckedImages, "unpublishTopicUncheckedImages").mockResolvedValue([])
	spyOn(publishedUncheckedImages, "redrawUnpublishedImageFiles").mockResolvedValue(undefined)
	spyOn(topicIndexing, "refreshChangedTopic").mockResolvedValue(undefined)
	spyOn(packageSkill, "verifySkillSave").mockResolvedValue(undefined)
	spyOn(packageSkill, "savePackageSkill").mockResolvedValue(undefined)

	// the start comes after the rows are committed
	const saveSteps = recordSaveSteps()
	expect((await updateTopic("user-1", "topic-1", skillTopicPayload, {} as never)).status).toBe("saved")
	expect(saveSteps).toEqual(["committed", "started topic-1"])
})

test("a save without a package starts nothing, and a start that fails is reported and never fails the save", async () => {
	const startSkillExtractionsSpy = spyOn(skillExtractionStarts, "startSkillExtractions")
	startSkillGuide("topic-1", { visibility: "public" })
	startSkillGuide("topic-1", { visibility: "public", packageSkill: null })
	expect(startSkillExtractionsSpy).not.toHaveBeenCalled()

	// the jobs of the Topic cannot be read
	const databaseError = new Error("the database is down")
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	spyOn(console, "error").mockImplementation(() => {})
	startSkillExtractionsSpy.mockRejectedValue(databaseError)
	startSkillGuide("topic-1", { visibility: "public", packageSkill: npmAssignment })
	await Bun.sleep(0)
	expect(reportErrorSpy).toHaveBeenCalledWith(databaseError, "worker", {
		operation: "skillEntries",
		topicId: "topic-1",
	})
})

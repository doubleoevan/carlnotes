import { expect, test } from "bun:test"
import type { SkillEntry } from "@carlnotes/contracts/packageSkills"
import type { SkillFolderEntry } from "./chooseSkillFolderEntries"
import { planUnrunSkillChecks } from "./repeatUnrunSkillChecks"

// a change of a folder, the newest release of its range, and the revision that a reader sees
type CheckedChange = { digest: string; status: "passed" | "unrun"; newestRelease?: string; published?: string }

const pins = ["4.0.0", "4.30.0", "4.60.0"]
const sixHoursInMilliseconds = 6 * 60 * 60 * 1000

function planChecks(changes: CheckedChange[], isSecondCheck: boolean, commitAgeMilliseconds = 0) {
	const folderEntries = changes.map(({ digest, newestRelease = "4.60.0", published = null }) => {
		const range = newestRelease === "4.60.0" ? ">=4.0.0 <5.0.0" : ">=4.0.0 <4.31.0"
		const entry = { registry: "npm", range, checkedThrough: newestRelease } as SkillEntry
		return { row: { published }, revision: { digest, entry } } as SkillFolderEntry
	})

	// a passed change names the releases of its check
	const results = changes.map(({ digest, status, newestRelease = "4.60.0" }) => ({
		id: digest,
		digest,
		status,
		versions: status === "passed" ? ["3.9.0", "4.0.0", newestRelease] : [],
	}))
	const plan = planUnrunSkillChecks({ results, folderEntries, pins, isSecondCheck, commitAgeMilliseconds })
	return { ended: [...plan.endedDigests], shouldCheckAgain: plan.shouldCheckAgain }
}

const passedChange: CheckedChange = { digest: "passed", status: "passed" }
const unrunChange: CheckedChange = { digest: "unrun", status: "unrun" }

test("a change without a result gets a second check and then ends", () => {
	expect(planChecks([passedChange, unrunChange], false)).toEqual({ ended: [], shouldCheckAgain: true })
	expect(planChecks([passedChange, unrunChange], true)).toEqual({ ended: ["unrun"], shouldCheckAgain: false })
})

test("a public revision without a result never ends, and its next check waits six hours", () => {
	const publicChange = { ...unrunChange, published: "unrun" }
	expect(planChecks([passedChange, publicChange], true)).toEqual({ ended: [], shouldCheckAgain: false })
	expect(planChecks([passedChange, publicChange], true, sixHoursInMilliseconds)).toEqual({
		ended: [],
		shouldCheckAgain: true,
	})
})

test("the newer revision of a public change ends without the public one", () => {
	expect(planChecks([passedChange, { ...unrunChange, published: "public" }], true).ended).toEqual(["unrun"])
})

test("no change ends within six hours if no other change had a result", () => {
	expect(planChecks([unrunChange], false)).toEqual({ ended: [], shouldCheckAgain: false })
	expect(planChecks([unrunChange], false, sixHoursInMilliseconds)).toEqual({ ended: [], shouldCheckAgain: true })
	expect(planChecks([unrunChange], true)).toEqual({ ended: [], shouldCheckAgain: false })
	expect(planChecks([unrunChange], true, sixHoursInMilliseconds)).toEqual({ ended: ["unrun"], shouldCheckAgain: false })

	// also if the change's range ends before an older release
	expect(planChecks([{ ...unrunChange, newestRelease: "4.30.0" }], true).ended).toEqual([])
})

test("no change ends while the newest release gives the public ones no result either", () => {
	const publicChange = { digest: "newer", status: "unrun", published: "public" } as const
	const olderChange = { digest: "older", status: "passed", newestRelease: "4.30.0" } as const
	expect(planChecks([unrunChange, publicChange, olderChange], true, sixHoursInMilliseconds)).toEqual({
		ended: [],
		shouldCheckAgain: true,
	})
})

test("a range that ends before an older release ends after its second check", () => {
	const olderChange = { ...unrunChange, newestRelease: "4.30.0", published: "public" }
	expect(planChecks([passedChange, olderChange], false).shouldCheckAgain).toBe(true)
	expect(planChecks([passedChange, olderChange], true).ended).toEqual(["unrun"])
})

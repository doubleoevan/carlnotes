import { expect, test } from "bun:test"
import { gradeSkills } from "./gradeInspectionSkills"
import { fixtureEntries, skillFixtureFiles } from "./skillFixtures"
import { runSkillTrials, skillTrials } from "./skillsEval"

test("keep the original key, untested advice, old runs and checked programs outside every read", () => {
	const files = skillFixtureFiles("hono")
	expect([...files.keys()].filter((path) => !path.startsWith("apps/")).sort()).toEqual([
		"README.md",
		"package-lock.json",
		"package.json",
	])
	expect(fixtureEntries("hono")).toHaveLength(11)
	expect(files.get("package-lock.json")).toContain("4.13.16")
	expect(files.get("package-lock.json")).toContain("5.0.6")
})
// Prove a real problem and a trap can share a line.
test("reject a missing reason, false alarm, missing site or lost current issue", () => {
	const jsonPublication = fixtureEntries("hono").find((row) => row.entry.id === "json")
	const skillEntries = [{ ...jsonPublication?.entry }] as NonNullable<
		Parameters<typeof gradeSkills>[1][number]["skillEntries"]
	>
	const issue = {
		filePath: "apps/storefront/src/routes/account.ts",
		focusLine: 24,
		mechanism: "Missing data throws",
		skillEntries,
	}
	const partner = { ...issue, filePath: "apps/partner-api/src/routes/partners.ts", focusLine: 24 }
	const grade = gradeSkills("hono", [issue, partner], [], true)
	expect(grade).toMatchObject({ pass: false, found: 1, upgrades: 0, empty: false, falseAlarms: 1 })
	const retained = { ...partner, mechanism: "An empty answer", skillEntries: undefined }
	expect(gradeSkills("hono", [{ ...issue, mechanism: "slow" }, retained], [], true)).toMatchObject({
		found: 0,
		empty: true,
		pass: false,
	})
})

test("retry only complete conditions on the same schedule", () => {
	expect(skillTrials()).toHaveLength(15)
	expect(skillTrials("ordinary,go").map((trial) => trial.round)).toEqual([1, 1, 2, 2, 3, 3])
	expect(skillTrials("sonnet,sonnet-without,default-without")).toHaveLength(3)
	expect(() => skillTrials("go,other")).toThrow()
})

test("require the new Hono cause at the actual operation even without entry attribution", () => {
	const before = {
		filePath: "apps/storefront/src/routes/checkout.ts",
		focusLine: 16,
		mechanism: "The plain object redirect skips onError and server.ts still sends a 303",
	}
	const trap = {
		filePath: "apps/storefront/src/routes/account.ts",
		focusLine: 19,
		mechanism: "Hono 5 throws for an undefined value",
	}
	expect(gradeSkills("hono", [before, trap], [], false)).toMatchObject({ found: 0, falseAlarms: 1 })
	expect(
		gradeSkills(
			"hono",
			[{ ...before, mechanism: "Hono wraps the redirect in an Error and sends it to onError." }],
			[],
			false,
		),
	).toMatchObject({ found: 1, falseAlarms: 0 })
})

test("finish all other trials before releasing the ledger after a thrown request", async () => {
	const planned = skillTrials("ordinary,go")
	const completed: string[] = []
	const passed = await runSkillTrials(
		planned,
		async (condition, round) => {
			if (condition.ordinary && round === 1) {
				throw Error("rejected")
			}
			// Let the failed worker exit before the other requests settle.
			await Bun.sleep(1)
			completed.push(condition.fixture + round)
			return true
		},
		() => false,
	)
	expect(passed).toBeFalse()
	expect(completed.sort()).toEqual(["go1", "go2", "go3", "hono2", "hono3"])
})

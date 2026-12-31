// runs the publishing job on a real database over an in-memory repository: which changes become public, which ones end,
// and what a stopped run leaves
import { afterEach, expect, mock, test } from "bun:test"
import { db } from "@carlnotes/db"
import { skillCoverageLines, skillExtractions } from "@carlnotes/db/schema/packageSkills"
import { eq } from "drizzle-orm"
import { isIsolatedInspectionDatabase } from "../inspections/inspectionRecoveryFixtures"
import {
	failsFrom,
	givesNoResultFrom,
	type ProgramOutcome,
	runWithWaitingChanges,
	stubSkillRepairs,
} from "./skillPublicationTestFixtures"

afterEach(() => {
	mock.restore()
})

// a program that never gives a result, and the reason that its change keeps
const givesNoResult = givesNoResultFrom("4.0.0")
const noResultReason = "The check gave no result twice."
const testWithDatabase = test.skipIf(!isIsolatedInspectionDatabase)

testWithDatabase(
	"the passed changes go public first, and a change that never gives a result ends after one repair",
	async () => {
		const waitingChanges = { changes: ["first", "second", "third"], outcomes: { "third(1)": givesNoResult } }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, repositoryStandIn, ...fixture }) => {
			const { checkRuns, pullRequests } = repositoryStandIn.repository
			const repairReasons = stubSkillRepairs(packageName, null)

			// the first pull request checks all three, and it cannot merge
			await fixture.runPublishingJob()
			repositoryStandIn.finishChecks()
			expect(checkRuns.map(({ results }) => results?.length)).toEqual([3])
			expect(repositoryStandIn.readPublicEntries(packageName)).toEqual([])

			// the next one holds the two that passed. they become public only with main's check
			await fixture.runPublishingJob()
			await fixture.runPublishingJob()
			repositoryStandIn.finishChecks()
			expect(repositoryStandIn.readPublicEntries(packageName).map(({ api }) => api)).toEqual([
				"Widget.first",
				"Widget.second",
			])
			expect(await fixture.readPublicChanges()).toEqual([])

			// the third change has two more checks and one repair before it ends
			expect(await fixture.runUntilIdle()).toEqual(["", "first, second"])
			const line = await fixture.readLine("third")
			expect(line?.state).toBe("notTestable")
			expect(line?.reason).toStartWith(noResultReason)
			expect(repairReasons).toEqual([line?.reason ?? ""])

			// the public folder counts it, and nothing follows
			const { files } =
				repositoryStandIn.repository.commits.get(repositoryStandIn.repository.branches.get("main") ?? "") ?? {}
			expect(files?.[`skills/${packageName}/coverage.json`]).toContain('"missing": 1')
			const checkCount = checkRuns.length
			await fixture.runUntilIdle()
			expect(checkRuns).toHaveLength(checkCount)
			expect(pullRequests.filter(({ state }) => state === "merged")).toHaveLength(1)
		})
	},
	30_000,
)

testWithDatabase(
	"a repair with a program that runs makes its change public",
	async () => {
		const waitingChanges = { changes: ["first", "second"], outcomes: { "second(1)": givesNoResult } }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, readWaitedMinutes, ...fixture }) => {
			const repairReasons = stubSkillRepairs(packageName, 2)
			expect(await fixture.runUntilIdle()).toEqual(["", "first", "first, second"])
			expect(await fixture.readLine("second")).toEqual({ state: "proved", reason: null })
			expect(repairReasons).toHaveLength(1)

			// a check that changes the next folder starts it with the job's next run, which keeps the whole way this short
			expect(readWaitedMinutes()).toBe(85)
		})
	},
	30_000,
)

testWithDatabase(
	"a repair that gives no result either ends its change",
	async () => {
		const outcomes = { "second(1)": givesNoResult, "second(2)": givesNoResult }
		const waitingChanges = { changes: ["first", "second"], outcomes }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, runUntilIdle, readLine }) => {
			const repairReasons = stubSkillRepairs(packageName, 2)
			expect(await runUntilIdle()).toEqual(["", "first"])

			// one repair is all that it gets
			expect((await readLine("second"))?.state).toBe("notTestable")
			expect(repairReasons).toHaveLength(1)
		})
	},
	30_000,
)

testWithDatabase(
	"a repair with the same program in other words ends its change without a search",
	async () => {
		const waitingChanges = { changes: ["first", "second"], outcomes: { "second(1)": givesNoResult } }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, repositoryStandIn, ...fixture }) => {
			stubSkillRepairs(packageName, 1)
			expect(await fixture.runUntilIdle()).toEqual(["", "first"])
			expect((await fixture.readLine("second"))?.state).toBe("notTestable")

			// the first two folders get one check each. the second change then gets two before its repair and two after it
			expect(repositoryStandIn.repository.checkRuns.filter(({ pr }) => pr !== null)).toHaveLength(6)
		})
	},
	30_000,
)

testWithDatabase(
	"a change ends without a request if its Skill has no allowance left for the repair",
	async () => {
		const waitingChanges = { changes: ["first", "second"], outcomes: { "second(1)": givesNoResult } }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, skillExtractionId, ...fixture }) => {
			const repairReasons = stubSkillRepairs(packageName, 2)
			const skillJobFilter = eq(skillExtractions.id, skillExtractionId)
			await db.update(skillExtractions).set({ spent: 9.7 }).where(skillJobFilter)
			expect(await fixture.runUntilIdle()).toEqual(["", "first"])

			// the reason names both, and the job spent nothing more
			const line = await fixture.readLine("second")
			expect(line?.state).toBe("notTestable")
			expect(line?.reason).toStartWith(`No further repair available. ${noResultReason}`)
			expect(repairReasons).toEqual([])
			const [job] = await db.select({ spent: skillExtractions.spent }).from(skillExtractions).where(skillJobFilter)
			expect(job?.spent).toBe(9.7)
		})
	},
	30_000,
)

testWithDatabase(
	"a change from the job of an earlier writer version ends without a repair",
	async () => {
		const waitingChanges = { changes: ["first", "second"], outcomes: { "second(1)": givesNoResult } }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, topicId, skillExtractionId, ...fixture }) => {
			const repairReasons = stubSkillRepairs(packageName, 2)

			// give the lines to another job of the same package
			const earlierJobId = `${skillExtractionId}:earlier`
			await db
				.insert(skillExtractions)
				.values({ id: earlierJobId, name: packageName, topicId, generation: 1, budget: 10, doneAt: new Date() })
			await db
				.update(skillCoverageLines)
				.set({ extractionId: earlierJobId })
				.where(eq(skillCoverageLines.extractionId, skillExtractionId))

			// no request follows
			expect(await fixture.runUntilIdle()).toEqual(["", "first"])
			expect((await fixture.readLine("second"))?.state).toBe("notTestable")
			expect(repairReasons).toEqual([])
		})
	},
	30_000,
)

testWithDatabase(
	"a failing release starts a search for the longest range that passes, which holds no other change back",
	async () => {
		const waitingChanges = { changes: ["first", "second"], outcomes: { "second(1)": failsFrom("4.45.0") } }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, repositoryStandIn, ...fixture }) => {
			const repairReasons = stubSkillRepairs(packageName, 2)

			// the first change does not wait for the search. the range then grows until the failing release, and a failed
			// check on the way takes nothing back
			expect(await fixture.runUntilIdle()).toEqual([
				"",
				"first",
				"first, second <4.31.0",
				"first, second <4.39.0",
				"first, second <4.43.0",
				"first, second <4.45.0",
			])
			expect(repairReasons).toEqual([])

			// 61 releases take one check that fails and at most six that search, besides the one of the first change
			expect(repositoryStandIn.repository.checkRuns.filter(({ pr }) => pr !== null).length).toBeLessThanOrEqual(8)
			expect(fixture.readWaitedMinutes()).toBe(150)
		})
	},
	30_000,
)

testWithDatabase(
	"a search goes on before a release that gives no result",
	async () => {
		const outcomes: Record<string, ProgramOutcome> = {
			"second(1)": (release) => (release === "4.30.0" ? "unrun" : failsFrom("4.45.0")(release)),
		}
		const waitingChanges = { changes: ["first", "second"], outcomes }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, runUntilIdle }) => {
			const repairReasons = stubSkillRepairs(packageName, 2)
			const publicStates = await runUntilIdle()

			// the range ends before that release, although a later one passes
			expect(publicStates.slice(0, 3)).toEqual(["", "first", "first, second <4.16.0"])
			expect(publicStates.at(-1)).toBe("first, second <4.30.0")
			expect(repairReasons).toEqual([])
		})
	},
	30_000,
)

testWithDatabase(
	"a change that fails on its first release gets the one repair of a failed check and then ends",
	async () => {
		const waitingChanges = { changes: ["first"], outcomes: { "second(1)": failsFrom("4.0.0") } }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, addChange, ...fixture }) => {
			const repairReasons = stubSkillRepairs(packageName, null)
			await fixture.runUntilIdle()
			const minutesUntilFirst = fixture.readWaitedMinutes()
			await addChange("second")
			expect(await fixture.runUntilIdle()).toEqual(["first"])

			// one check takes ten minutes, and the next run ends the change
			expect((await fixture.readLine("second"))?.state).toBe("disproved")
			expect(repairReasons).toEqual(["Check failed at 4.0.0"])
			expect(fixture.readWaitedMinutes() - minutesUntilFirst).toBe(15)
		})
	},
	30_000,
)

testWithDatabase(
	"a repair of a failed check that gives no result ends its change",
	async () => {
		const outcomes = { "second(1)": failsFrom("4.0.0"), "second(2)": givesNoResult }
		const waitingChanges = { changes: ["first", "second"], outcomes }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, runUntilIdle, readLine }) => {
			const repairReasons = stubSkillRepairs(packageName, 2)
			expect(await runUntilIdle()).toEqual(["", "first"])

			// the result of the first program starts no search for the repaired one
			expect((await readLine("second"))?.state).toBe("notTestable")
			expect(repairReasons).toEqual(["Check failed at 4.0.0"])
		})
	},
	30_000,
)

testWithDatabase(
	"a change that passed once and then gives no result ends, and holds no other passed change back",
	async () => {
		const outcomes: Record<string, ProgramOutcome> = { "third(1)": givesNoResult }
		const waitingChanges = { changes: ["first", "second", "third"], outcomes }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, repositoryStandIn, ...fixture }) => {
			const repairReasons = stubSkillRepairs(packageName, null)

			// the second one passes with the third one in its folder, and gives no result without it
			await fixture.runPublishingJob()
			repositoryStandIn.finishChecks()
			outcomes["second(1)"] = givesNoResult
			expect(await fixture.runUntilIdle()).toEqual(["", "first"])

			// both changes without a result end
			expect((await fixture.readLine("second"))?.state).toBe("notTestable")
			expect((await fixture.readLine("third"))?.state).toBe("notTestable")
			expect(repairReasons).toHaveLength(2)
		})
	},
	30_000,
)

testWithDatabase(
	"a public change keeps its public program if a newer one gives no result",
	async () => {
		const waitingChanges = { changes: ["first", "second"], outcomes: { "second(2)": givesNoResult } }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, addChange, runUntilIdle, readLine }) => {
			const repairReasons = stubSkillRepairs(packageName, null)
			await runUntilIdle()

			// the newer program keeps its place while another change goes public
			await addChange("second", 2)
			await addChange("third")
			expect(await runUntilIdle()).toEqual(["first, second", "first, second, third"])
			expect((await readLine("second", 2))?.state).toBe("notTestable")
			expect(repairReasons).toHaveLength(1)
		})
	},
	30_000,
)

testWithDatabase(
	"a public change that fails inside its public range is withdrawn",
	async () => {
		const outcomes: Record<string, ProgramOutcome> = {}
		await runWithWaitingChanges({ changes: ["first"], outcomes }, async ({ packageName, addChange, ...fixture }) => {
			stubSkillRepairs(packageName, null)
			await fixture.runUntilIdle()

			// the next folder checks the public change again
			outcomes["first(1)"] = failsFrom("4.0.0")
			await addChange("second")
			expect(await fixture.runUntilIdle()).toEqual(["first", "", "second"])
		})
	},
	30_000,
)

testWithDatabase(
	"a public program that fails beside a newer one is withdrawn, and holds no other change back",
	async () => {
		const outcomes: Record<string, ProgramOutcome> = { "second(2)": givesNoResult }
		const waitingChanges = { changes: ["first", "second"], outcomes }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, addChange, ...fixture }) => {
			stubSkillRepairs(packageName, null)
			await fixture.runUntilIdle()
			const minutesUntilPublic = fixture.readWaitedMinutes()

			// the newer program gives no result, so the folder of the third change holds the public one
			outcomes["second(1)"] = failsFrom("4.0.0")
			await addChange("second", 2)
			await addChange("third")
			expect(await fixture.runUntilIdle()).toEqual(["first, second", "first", "first, third"])
			expect(fixture.readWaitedMinutes() - minutesUntilPublic).toBe(80)
		})
	},
	30_000,
)

testWithDatabase(
	"a longer range that fails on a release of the public one withdraws the change at once",
	async () => {
		const outcomes: Record<string, ProgramOutcome> = { "first(1)": failsFrom("4.45.0") }
		await runWithWaitingChanges({ changes: ["first"], outcomes }, async ({ repositoryStandIn, ...fixture }) => {
			while (!(await fixture.readPublicChanges()).length) {
				await fixture.runPublishingJob()
				repositoryStandIn.finishChecks()
			}
			expect(await fixture.readPublicChanges()).toEqual(["first <4.31.0"])

			// the next range fails on the first release
			outcomes["first(1)"] = failsFrom("4.0.0")
			await fixture.runPublishingJob()
			repositoryStandIn.finishChecks()
			await fixture.runPublishingJob()
			expect(await fixture.readPublicChanges()).toEqual([])
		})
	},
	30_000,
)

testWithDatabase(
	"public changes stay public until main's check of the next folder ends",
	async () => {
		await runWithWaitingChanges(
			{ changes: ["first"], outcomes: {} },
			async ({ repositoryStandIn, addChange, ...fixture }) => {
				expect(await fixture.runUntilIdle()).toEqual(["", "first"])

				// while the next pull request is open
				await addChange("second")
				await fixture.runPublishingJob()
				expect(await fixture.readPublicChanges()).toEqual(["first"])

				// after its merge, while main's check runs
				repositoryStandIn.finishChecks()
				const { blocker } = await fixture.runPublishingJob()
				expect(blocker).toBe("Waiting for successful main verification")
				expect(await fixture.readPublicChanges()).toEqual(["first"])

				// after main's check
				repositoryStandIn.finishChecks()
				await fixture.runPublishingJob()
				expect(await fixture.readPublicChanges()).toEqual(["first", "second"])
			},
		)
	},
	30_000,
)

testWithDatabase(
	"a merged change without a result on main is not public, and takes no public change back",
	async () => {
		const outcomes: Record<string, ProgramOutcome> = { "second(1) on main": givesNoResult }
		await runWithWaitingChanges(
			{ changes: ["first"], outcomes },
			async ({ repositoryStandIn, addChange, ...fixture }) => {
				expect(await fixture.runUntilIdle()).toEqual(["", "first"])
				await addChange("second")

				// the pull request passes and merges
				for (let runCount = 0; runCount < 5; runCount++) {
					await fixture.runPublishingJob()
					repositoryStandIn.finishChecks()
					expect(await fixture.readPublicChanges()).toEqual(["first"])
				}
				expect((await fixture.runPublishingJob()).blocker).toBe("Waiting for successful main verification")

				// the next folder gives main another check
				delete outcomes["second(1) on main"]
				await addChange("third")
				expect(await fixture.runUntilIdle()).toEqual(["first", "first, second, third"])
			},
		)
	},
	30_000,
)

testWithDatabase(
	"a public folder that someone else changed is withdrawn until its next check",
	async () => {
		await runWithWaitingChanges(
			{ changes: ["first"], outcomes: {} },
			async ({ packageName, repositoryStandIn, ...fixture }) => {
				await fixture.runUntilIdle()

				// push another text to main, past the publisher
				const { repository } = repositoryStandIn
				const mainCommit = repository.commits.get(repository.branches.get("main") ?? "")!
				const files = { ...mainCommit.files, [`skills/${packageName}/SKILL.md`]: "Changed by hand" }
				repository.commits.set("f".repeat(40), { ...mainCommit, sha: "f".repeat(40), files, parents: [mainCommit.sha] })
				repository.branches.set("main", "f".repeat(40))
				await fixture.runPublishingJob("Waiting for proof of the changed default folder")
				expect(await fixture.readPublicChanges()).toEqual([])

				// the publisher restores its own text
				expect(await fixture.runUntilIdle()).toEqual(["", "first"])
			},
		)
	},
	30_000,
)

testWithDatabase(
	"a new release without a result ends the range of a public change before it, and holds no other change back",
	async () => {
		const waitingChanges = { changes: ["first", "second"], outcomes: { "second(1)": givesNoResultFrom("4.61.0") } }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, releases, addChange, runUntilIdle }) => {
			const repairReasons = stubSkillRepairs(packageName, 2)
			await runUntilIdle()
			releases.push("4.61.0")
			await addChange("third")

			// the new change does not wait for the second one, which stays public until it has its range
			expect(await runUntilIdle()).toEqual(["first, second", "first, second, third", "first, second <4.61.0, third"])
			expect(repairReasons).toEqual([])
		})
	},
	30_000,
)

testWithDatabase(
	"an outage ends no change, and the folder has its next check six hours later",
	async () => {
		const outcomes: Record<string, ProgramOutcome> = { "first(1)": givesNoResult, "second(1)": givesNoResult }
		const waitingChanges = { changes: ["first", "second"], outcomes }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, repositoryStandIn, ...fixture }) => {
			const repairReasons = stubSkillRepairs(packageName, 2)

			// the runs that follow start no second check
			for (let runCount = 0; runCount < 5; runCount++) {
				await fixture.runPublishingJob()
				repositoryStandIn.finishChecks()
			}
			expect(repositoryStandIn.repository.checkRuns).toHaveLength(1)

			// the runner works again
			const head = repositoryStandIn.repository.branches.get(`publish/${packageName}`) ?? ""
			repositoryStandIn.repository.commits.get(head)!.date = new Date(Date.now() - 6 * 60 * 60 * 1000)
			delete outcomes["first(1)"]
			delete outcomes["second(1)"]
			expect(await fixture.runUntilIdle()).toEqual(["", "first, second"])
			expect(repairReasons).toEqual([])
		})
	},
	30_000,
)

testWithDatabase(
	"eight changes with every outcome at once each reach their end",
	async () => {
		const outcomes = {
			"unrun(1)": givesNoResult,
			"unrun(2)": givesNoResult,
			"repaired(1)": givesNoResult,
			"wrong(1)": failsFrom("4.0.0"),
			"wrong(2)": failsFrom("4.0.0"),
			"early(1)": failsFrom("4.2.0"),
			"late(1)": failsFrom("4.60.0"),
			"lateunrun(1)": givesNoResultFrom("4.60.0"),
		}
		const changes = ["first", "second", "unrun", "repaired", "wrong", "early", "late", "lateunrun"]
		await runWithWaitingChanges({ changes, outcomes }, async ({ packageName, runUntilIdle, readLine }) => {
			const repairReasons = stubSkillRepairs(packageName, 2)
			const publicStates = await runUntilIdle()
			expect(publicStates.slice(0, 2)).toEqual(["", "first, second"])
			expect(publicStates.at(-1)).toBe("early <4.2.0, first, late <4.60.0, lateunrun, repaired, second")

			// a change that is not public has its reason
			expect((await readLine("unrun"))?.state).toBe("notTestable")
			expect((await readLine("wrong"))?.state).toBe("disproved")
			expect(repairReasons).toHaveLength(4)
		})
	},
	30_000,
)

// each request that writes to the repository. the pull request is updated once the third change leaves it
const writeRequests = [
	["POST /git/trees"],
	["POST /git/commits"],
	["POST /git/refs"],
	["PATCH /git/refs/heads/publish/PACKAGE"],
	["POST /pulls"],
	["PATCH /pulls/2"],
	["POST /graphql"],
]

testWithDatabase.each(writeRequests)(
	"a run that stops after %s goes on without another pull request, and takes no public change back",
	async (request) => {
		const waitingChanges = { changes: ["first"], outcomes: { "third(1)": givesNoResult } }
		await runWithWaitingChanges(waitingChanges, async ({ packageName, repositoryStandIn, addChange, ...fixture }) => {
			stubSkillRepairs(packageName, null)
			await fixture.runUntilIdle()
			await addChange("second")
			await addChange("third")

			// the run that follows finds what the stopped one wrote
			repositoryStandIn.loseNextReply(request.replace("PACKAGE", packageName))
			const toleratedBlocker =
				request === "POST /graphql" ? "Auto-merge unavailable" : "Could not verify the Skill publisher or its inputs"
			expect(await fixture.runUntilIdle(toleratedBlocker)).toEqual(["first", "first, second"])
			expect(repositoryStandIn.isReplyLost()).toBe(true)

			// the third change ends in a pull request of its own
			expect((await fixture.readLine("third"))?.state).toBe("notTestable")
			const pullRequestStates = repositoryStandIn.repository.pullRequests.map(({ state }) => state)
			expect(pullRequestStates).toEqual(["merged", "merged", "closed"])
		})
	},
	30_000,
)

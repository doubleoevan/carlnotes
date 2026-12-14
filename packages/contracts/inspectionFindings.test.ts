import { expect, test } from "bun:test"
import { inspectionFindingsQuery, toGitHubPermalink, toShownLines } from "./inspectionFindings"

test("the shown lines are 15 around the focus line inside the range", () => {
	expect(toShownLines({ startLine: 120, endLine: 180, focusLine: 150 })).toEqual({ startLine: 143, endLine: 157 })
	expect(toShownLines({ startLine: 120, endLine: 180, focusLine: 120 })).toEqual({ startLine: 120, endLine: 134 })
	expect(toShownLines({ startLine: 120, endLine: 180, focusLine: 178 })).toEqual({ startLine: 166, endLine: 180 })
	expect(toShownLines({ startLine: 40, endLine: 48, focusLine: 44 })).toEqual({ startLine: 40, endLine: 48 })
	expect(toShownLines({ startLine: 10, endLine: 24, focusLine: 24 })).toEqual({ startLine: 10, endLine: 24 })
})

test("a permalink names the commit and the shown lines", () => {
	const permalink = toGitHubPermalink({
		githubOwner: "acme",
		githubName: "shop",
		commitSha: "abc1234",
		filePath: "src/orders #2.ts",
		startLine: 143,
		endLine: 157,
	})
	expect(permalink).toBe("https://github.com/acme/shop/blob/abc1234/src/orders%20%232.ts#L143-L157")
})

test("the findings query reads one or more statuses and rejects an unknown one", () => {
	expect(inspectionFindingsQuery.parse({ statuses: "open,reopened" }).statuses).toEqual(["open", "reopened"])
	expect(inspectionFindingsQuery.parse({}).statuses).toBeUndefined()
	expect(inspectionFindingsQuery.safeParse({ statuses: "closed" }).success).toBe(false)
})

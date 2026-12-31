import { expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { authorizeSkills, github, type SkillAccess } from "@carlnotes/server/skillGithub"
import { enableSkillAutoMerge, publishSkillFolder, skillBranchFor, skillPullRequestText } from "./publishSkillFolder"
import { validateSkillReport } from "./skillCheckReport"
import { diffSkillFolder } from "./skillFolderFiles"
import { publishSkills } from "./syncSkillPublications"

const grants = { metadata: "read", actions: "read", contents: "write", pull_requests: "write" }
const repo = {
	id: 12,
	owner: { id: 1, login: "carlnotes" },
	full_name: "carlnotes/skills",
	archived: false,
	private: false,
	default_branch: "main",
}
const settings = {
	SKILLS_REPOSITORY: "carlnotes/skills",
	SKILLS_GITHUB_APP_CLIENT_ID: "fixture",
	SKILLS_GITHUB_APP_PRIVATE_KEY: "unused",
}
const signal = new AbortController().signal
const sha = "a".repeat(40)
const access: SkillAccess = {
	id: 12,
	ownerId: 1,
	slug: "skill",
	key: "fixture",
	signal,
	send: async () => {
		throw Error("Unexpected network")
	},
}
const pr = {
	number: 2,
	node_id: "2",
	user: { login: "skill[bot]" },
	head: { ref: "publish/hono", sha, repo },
	base: { ref: "main" as const, repo },
	auto_merge: null,
}

test("deny missing settings, additional permissions and other repositories", async () => {
	let calls = 0
	const send = async () => {
		calls++
		return Response.json({})
	}
	// Do no network work with incomplete settings.
	await expect(authorizeSkills({}, signal, null, send)).rejects.toThrow()
	expect(calls).toBe(0)
	for (const mode of ["workflows", "extra", "valid"]) {
		const permissions = mode === "workflows" ? { ...grants, workflows: "write" } : grants
		const replies = [
			{ client_id: "fixture", slug: "skill", permissions },
			[{ id: 8, account: repo.owner, repository_selection: "selected", permissions, suspended_at: null }],
			{ token: "inventory", permissions: { metadata: "read" }, expires_at: "2099-01-01T00:00:00Z" },
			{ total_count: mode === "extra" ? 2 : 1, repositories: [repo] },
			null,
			{ token: "writer", permissions, expires_at: "2099-01-01T00:00:00Z", repositories: [repo] },
		]
		const paths: string[] = []
		const issued = authorizeSkills(
			settings,
			signal,
			null,
			async (url, options) => {
				paths.push(url)
				if (paths.length === 6) {
					expect(JSON.parse(String(options.body)).repository_ids).toEqual([12])
				}
				return Response.json(replies.shift())
			},
			() => "fixture",
		)
		// Fail closed on excessive grants or an extra repository.
		if (mode === "valid") {
			expect((await issued).id).toBe(12)
		} else {
			await expect(issued).rejects.toThrow()
		}
		expect(paths.some((path) => path.includes("/repos/"))).toBe(false)
	}
})

test("write only the package branch and use only verified citations in copy", async () => {
	expect(skillBranchFor("hono")).toBe("publish/hono")
	expect(() => diffSkillFolder({ ".github/workflows/a": "sha" }, {}, "hono")).toThrow()
	expect(diffSkillFolder({ "skills/hono/SKILL.md": "old" }, {}, "hono")[0]).toMatchObject({ sha: null })
	expect(skillPullRequestText("hono", []).title).toBe("Update hono skill")
	await expect(github(access, "/git/refs/heads/main", "PATCH", {})).rejects.toThrow("Forbidden")
	await expect(github(access, "/pulls/2/merge", "POST")).rejects.toThrow("Forbidden")
})

test("required GitHub Actions check with no review or update requirement", async () => {
	for (const accepted of [false, true]) {
		const calls: string[] = []
		const request = enableSkillAutoMerge(
			{
				...access,
				send: async (url, opts) => {
					calls.push(url)
					if (url.includes("/rules/")) {
						return Response.json([
							{ type: "pull_request" },
							{ type: "non_fast_forward" },
							{
								type: "required_status_checks",
								parameters: { required_status_checks: [{ context: "Verify package skills", integration_id: 15368 }] },
							},
						])
					}
					expect(JSON.parse(String(opts.body)).variables.input.expectedHeadOid).toBe(sha)
					return Response.json(
						accepted
							? { data: { enablePullRequestAutoMerge: { pullRequest: { autoMergeRequest: { enabledAt: "now" } } } } }
							: { errors: [{}] },
					)
				},
			},
			pr,
		)
		// Treat GraphQL errors as refusals even when HTTP succeeded.
		if (accepted) {
			await request
		} else {
			await expect(request).rejects.toThrow("refused auto-merge")
		}
		// Verify the final operation requests auto-merge.
		expect(calls.at(-1)).toEndWith("/graphql")
	}
})
test("unconfirmed head or missing evidence cannot be published", async () => {
	const receipt = {
		repository: 12,
		run: 2,
		attempt: 1,
		event: "push",
		pr: null,
		head: sha,
		base: sha,
		toolchain: "bun-1.4.4-ts-5.9.3",
		reports: [{ slug: "hono", tree: "hash", results: [] }],
	}
	const expected = {
		repository: 12,
		run: 2,
		attempt: 1,
		pr: null,
		head: sha,
		slug: "hono",
		tree: "hash",
		entries: [],
		success: true,
	}
	expect(validateSkillReport(receipt, expected).run).toBe(2)
	expect(() => validateSkillReport({ ...receipt, head: "b".repeat(40) }, expected)).toThrow()
	expect(() => validateSkillReport({ ...receipt, attempt: 2 }, expected)).toThrow()
	expect(() => validateSkillReport(receipt, { ...expected, expectedBase: "b".repeat(40) })).toThrow()
	expect(() => validateSkillReport({ ...receipt, reports: [] }, expected)).toThrow()
	await expect(
		publishSkillFolder(access, {
			name: "hono",
			topicId: null,
			entries: [],
			previousHead: null,
			beforeWrite: async () => {},
		}),
	).rejects.toThrow("Unexpected network")
})

test("close this App's empty proposal after all candidates fail without touching the default branch", async () => {
	const writes: unknown[] = []
	const send: SkillAccess["send"] = async (url, options) => {
		if (options.method === "PATCH") {
			writes.push([new URL(url).pathname, JSON.parse(String(options.body))])
			return Response.json({ ...pr, state: "closed" })
		}
		// Simulate one managed branch and an empty main.
		if (url.includes("/pulls?")) {
			return Response.json([pr])
		}
		if (url.includes("/git/trees/")) {
			return Response.json({ tree: [], truncated: false })
		}
		// Resolve each immutable head independently.
		if (url.includes("/git/ref/")) {
			return Response.json({ object: { sha: url.endsWith("/main") ? "b".repeat(40) : sha } })
		}
		throw Error("Unexpected request")
	}
	// Require exactly one PR close and no ref changes.
	const target = { name: "hono", topicId: null, entries: [], previousHead: sha, beforeWrite: async () => {} }
	expect((await publishSkillFolder({ ...access, send }, target)).pr).toBeNull()
	expect(writes).toEqual([["/repos/carlnotes/skills/pulls/2", { state: "closed" }]])
	// Refuse a stale generation before the first write.
	await expect(
		publishSkillFolder(
			{ ...access, send },
			{
				...target,
				beforeWrite: async () => {
					throw Error("Stale")
				},
			},
		),
	).rejects.toThrow("Stale")
	expect(writes.length).toBe(1)
})

test("the scheduled job exits before reading settings or GitHub when idle", async () => {
	const queries = stubConnectionPool(() => [])
	try {
		const settings = new Proxy(
			{},
			{
				get() {
					throw Error("Unexpected authentication")
				},
			},
		)
		expect(await publishSkills(settings, signal)).toBe(0)
		expect(queries).toHaveLength(1)
	} finally {
		restoreConnectionPool()
	}
})

test("publish the package through one managed PR and keep a refused auto-merge visible", async () => {
	const head = "b".repeat(40)
	const writes: string[] = []
	const send: SkillAccess["send"] = async (url, options) => {
		const path = new URL(url).pathname.slice("/repos/carlnotes/skills".length)
		const body = JSON.parse(String(options.body ?? "null"))
		// Separate inventory reads from the asserted list of writes.
		if (options.method === "GET") {
			return readFolderFixture(path, head, body)
		}
		writes.push(path)
		// Verify the new tree can remove only the package's own file.
		if (path === "/git/trees") {
			expect(body.tree).toEqual([{ path: "skills/hono/SKILL.md", type: "blob", mode: "100644", sha: null }])
			return Response.json({ sha })
		}
		if (path === "/git/commits") {
			expect(body.parents).toEqual([head])
			return Response.json({ sha })
		}
		// Open the publisher's branch against main with no merge call.
		if (path === "/git/refs") {
			expect(body.ref).toBe("refs/heads/publish/hono")
			return Response.json({})
		}
		// Accept the managed pull request only.
		if (path === "/pulls") {
			expect(body).toMatchObject({ base: "main", head: "publish/hono" })
			return Response.json(pr)
		}
		throw Error("Unexpected GitHub path")
	}
	// Assert the complete write list and the visible reason.
	const result = await publishSkillFolder(
		{ ...access, send },
		{ name: "hono", topicId: null, entries: [], previousHead: null, beforeWrite: async () => {} },
	)
	expect(writes).toEqual(["/git/trees", "/git/commits", "/git/refs", "/pulls"])
	expect(result).toMatchObject({ pr: 2, confirmed: null, checks: null })
	expect(result.blocker).toContain("GitHub Actions")
})

test("recover only the recorded head when PR creation fails after the ref write", async () => {
	const base = "b".repeat(40)
	let head: string | null = null
	let intent: string | null = null
	let requests = 0
	// Simulate the repository state across attempts.
	const send: SkillAccess["send"] = async (url, options) => {
		const path = new URL(url).pathname.slice("/repos/carlnotes/skills".length)
		const body = JSON.parse(String(options.body ?? "null"))
		if (options.method === "GET") {
			// Expose the ref saved by the previous attempt.
			if (head && path === "/git/ref/heads/publish/hono") {
				return Response.json({ object: { sha: head } })
			}
			return readFolderFixture(path, base, body)
		}
		// Refuse to accept a ref without a durable checkpoint.
		if (path.startsWith("/git/refs")) {
			expect(body.sha).toBe(intent)
			head = body.sha
			return Response.json({})
		}
		// Drop only the first pull request.
		if (path === "/pulls") {
			requests++
			return requests === 1 ? new Response(null, { status: 503 }) : Response.json(pr)
		}
		return Response.json({ sha })
	}
	// Make the first attempt lose the PR creation response.
	const attempt = (previousHead: string | null) =>
		publishSkillFolder(
			{ ...access, send },
			{
				name: "hono",
				topicId: null,
				entries: [],
				previousHead,
				// Persist only a planned ref change.
				beforeWrite: async (move) => {
					if (move) {
						intent = move.to
					}
				},
			},
		)
	// Retry the same head with and without the checkpoint.
	await expect(attempt(null)).rejects.toThrow("503")
	expect<string | null>(intent).toBe(sha)
	await expect(attempt(null)).rejects.toThrow("Unrecognized")
	expect((await attempt(intent)).pr).toBe(2)
	expect(requests).toBe(2)
})

function readFolderFixture(path: string, head: string, body: unknown) {
	// Present one stale package folder to withdraw.
	if (path === "/git/ref/heads/main") {
		return Response.json({ object: { sha: head } })
	}
	// Include just the old markdown blob.
	if (path.startsWith("/git/trees/")) {
		return Response.json({
			truncated: false,
			tree: [{ path: "skills/hono/SKILL.md", mode: "100644", type: "blob", sha }],
		})
	}
	// Keep the package branch absent before the first write.
	if (path === "/git/ref/heads/publish/hono") {
		return new Response(null, { status: 404 })
	}
	if (path === "/pulls" && !body) {
		return Response.json([])
	}

	// Return the base tree and the missing rules.
	if (path.startsWith("/git/commits/")) {
		return Response.json({ tree: { sha: head } })
	}
	if (path === "/rules/branches/main") {
		return Response.json([])
	}
	throw Error("Unexpected read")
}

test("withdraw a changed folder before using a stale publication pointer", async () => {
	const base = "b".repeat(40)
	let withdrawn = false
	const send: SkillAccess["send"] = async (url, options) => {
		expect(options.method).toBe("GET")
		if (url.endsWith("heads/main")) {
			return Response.json({ object: { sha: base } })
		}
		// Compare a previous publication with an empty current folder.
		return Response.json({
			truncated: false,
			tree: url.includes(sha) ? [{ mode: "100644", path: "skills/hono/SKILL.md", sha, type: "blob" }] : [],
		})
	}
	// Refuse to write a replacement while the stored proof is stale.
	const target = {
		name: "hono",
		topicId: null,
		entries: [],
		previousHead: null,
		confirmed: sha,
		invalidate: async () => {
			withdrawn = true
		},
		beforeWrite: async () => {},
	}
	await expect(publishSkillFolder({ ...access, send }, target)).rejects.toThrow("Waiting for proof")
	expect(withdrawn).toBe(true)
})

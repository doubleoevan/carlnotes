// an in-memory stand-in for the public skills repository: its branches, its pull requests, its merge rule and its check.
// the tests of the publishing job share it
import { type SkillEntry, toSkillSlug } from "@carlnotes/contracts/packageSkills"
import type { SkillAccess } from "@carlnotes/server/skillGithub"
import type { SkillCheckResult } from "./publishSkillFolder"
import { skillDigest } from "./renderSkillFiles"
import { type readSkillChecks, validateSkillReport } from "./skillCheckReport"

type RepositoryFiles = Record<string, string>
type Commit = { sha: string; files: RepositoryFiles; message: string; date: Date; parents: string[] }
type PullRequest = {
	number: number
	branch: string
	title: string
	state: "open" | "closed" | "merged"
	hasAutoMerge: boolean
}

// one check of a head, which has no results while it runs. the check of a merge has no pull request
type CheckRun = {
	id: number
	slug: string
	head: string
	base: string
	pr: number | null
	results: SkillCheckResult[] | null
}

// the repository's state: its commits, the files of each tree, each branch's head, and its pull requests and checks
type Repository = {
	commits: Map<string, Commit>
	trees: Map<string, RepositoryFiles>
	branches: Map<string, string>
	pullRequests: PullRequest[]
	checkRuns: CheckRun[]
}

// what a request names in its path, asks in its query and sends in its body
type RepositoryRequest = { repository: Repository; pathParameter: string; query: URLSearchParams; body: unknown }
type RepositoryRoute = { method: string; path: RegExp; reply: (request: RepositoryRequest) => unknown }

/** What the check finds for one change of a folder. The second argument tells whether main has the folder. */
export type CheckSkillEntry = (entry: SkillEntry, isMainCheck: boolean) => Omit<SkillCheckResult, "id" | "digest">

const repositoryId = 12
const appSlug = "skill"
const branchPrefix = "publish/"

// the rules of main that the publisher requires before it turns on auto-merge
const mainRules = [
	{ type: "pull_request" },
	{ type: "non_fast_forward" },
	{
		type: "required_status_checks",
		parameters: { required_status_checks: [{ context: "Verify package skills", integration_id: 15368 }] },
	},
]

/**
 * Creates an empty repository. A check starts with each new head of a pull request and with each merge. It ends when the
 * test calls finishChecks, which then merges each pull request that passed.
 */
export function createSkillRepositoryStandIn(checkSkillEntry: CheckSkillEntry) {
	const repository: Repository = {
		commits: new Map(),
		trees: new Map(),
		branches: new Map(),
		pullRequests: [],
		checkRuns: [],
	}
	repository.branches.set("main", saveCommit(repository, {}, "Start", []))
	let lostRequest: string | null = null

	// reply to the publisher as GitHub does, with a 404 for a missing branch
	const send: SkillAccess["send"] = async (url, { method = "GET", body }) => {
		const { pathname, searchParams } = new URL(url)
		const path = pathname.replace("/repos/carlnotes/skills", "")
		const route = repositoryRoutes.find((candidate) => candidate.method === method && candidate.path.test(path))
		if (!route) {
			throw new Error(`unexpected ${method} ${path}`)
		}

		// give the route what the request names, asks and sends
		const pathParameter = path.match(route.path)?.[1] ?? ""
		const reply = route.reply({
			repository,
			pathParameter,
			query: searchParams,
			body: body && JSON.parse(String(body)),
		})
		if (`${method} ${path}` === lostRequest) {
			lostRequest = null
			throw new Error("the connection closed")
		}
		return reply === undefined ? new Response(null, { status: 404 }) : Response.json(reply)
	}

	// give the publisher the access that it has to the real repository
	const signal = new AbortController().signal
	const access: SkillAccess = { id: repositoryId, ownerId: 1, slug: appSlug, key: "fixture", signal, send }
	return {
		access,
		repository,
		/** Loses the next reply to a request that the repository carried out, as a stop of the job does. */
		loseNextReply: (request: string) => {
			lostRequest = request
		},
		isReplyLost: () => lostRequest === null,
		finishChecks: () => finishChecks(repository, checkSkillEntry),
		readSkillChecks: ((_access, target) => readFinishedCheck(repository, target)) satisfies typeof readSkillChecks,
		readPublicEntries: (packageKey: string) =>
			readFolderEntries(readFolder(readMain(repository).files, toSkillSlug(packageKey))),
	}
}

const repositoryRoutes: RepositoryRoute[] = [
	{
		method: "GET",
		path: /^\/git\/ref\/heads\/(.+)$/,
		reply: ({ repository, pathParameter }) => {
			const sha = repository.branches.get(pathParameter)
			return sha && { object: { sha } }
		},
	},
	{
		method: "GET",
		path: /^\/git\/trees\/(.+)$/,
		reply: ({ repository, pathParameter }) => ({
			truncated: false,
			tree: listTree(readFiles(repository, pathParameter)),
		}),
	},
	{
		method: "GET",
		path: /^\/git\/commits\/(.+)$/,
		reply: ({ repository, pathParameter }) => {
			const { message, date, files } = repository.commits.get(pathParameter)!
			return { message, committer: { date: date.toISOString() }, tree: { sha: saveTree(repository, files) } }
		},
	},
	{
		method: "GET",
		path: /^\/commits$/,
		reply: ({ repository, query }) => [{ sha: findLastChange(repository, query.get("path")!) }],
	},
	{ method: "GET", path: /^\/rules\/branches\/main$/, reply: () => mainRules },
	{
		method: "GET",
		path: /^\/pulls$/,
		reply: ({ repository, query }) => {
			const pullRequest = findOpenPullRequest(repository, query.get("head")!.replace("carlnotes:", ""))
			return pullRequest ? [toPullRequestReply(repository, pullRequest)] : []
		},
	},
	{
		method: "POST",
		path: /^\/git\/trees$/,
		reply: ({ repository, body }) => {
			const { base_tree, tree } = body as { base_tree: string; tree: { path: string; content?: string }[] }
			const files = { ...readFiles(repository, base_tree) }

			// a path without content leaves the tree
			for (const { path, content } of tree) {
				if (content === undefined) {
					delete files[path]
				} else {
					files[path] = content
				}
			}
			return { sha: saveTree(repository, files) }
		},
	},
	{
		method: "POST",
		path: /^\/git\/commits$/,
		reply: ({ repository, body }) => {
			const { tree, message, parents } = body as { tree: string; message: string; parents: string[] }
			return { sha: saveCommit(repository, readFiles(repository, tree), message, parents) }
		},
	},
	{
		method: "POST",
		path: /^\/git\/refs$/,
		reply: ({ repository, body }) => {
			const { ref, sha } = body as { ref: string; sha: string }
			return moveBranch(repository, ref.replace("refs/heads/", ""), sha)
		},
	},
	{
		method: "PATCH",
		path: /^\/git\/refs\/heads\/(.+)$/,
		reply: ({ repository, pathParameter, body }) =>
			moveBranch(repository, pathParameter, (body as { sha: string }).sha),
	},
	{
		method: "POST",
		path: /^\/pulls$/,
		reply: ({ repository, body }) => {
			const { head: branch, title } = body as { head: string; title: string }
			const number = repository.pullRequests.length + 1
			const pullRequest: PullRequest = { number, branch, title, state: "open", hasAutoMerge: false }
			repository.pullRequests.push(pullRequest)
			startPullRequestCheck(repository, branch)
			return toPullRequestReply(repository, pullRequest)
		},
	},
	{
		method: "PATCH",
		path: /^\/pulls\/(\d+)$/,
		reply: ({ repository, pathParameter, body }) => {
			const pullRequest = repository.pullRequests[Number(pathParameter) - 1]!
			Object.assign(pullRequest, body)
			return toPullRequestReply(repository, pullRequest)
		},
	},
	{
		method: "POST",
		path: /^\/graphql$/,
		reply: ({ repository, body }) => {
			const { variables } = body as { variables: { input: { pullRequestId: string } } }
			repository.pullRequests[Number(variables.input.pullRequestId) - 1]!.hasAutoMerge = true
			const autoMergeRequest = { enabledAt: new Date().toISOString() }
			return { data: { enablePullRequestAutoMerge: { pullRequest: { autoMergeRequest } } } }
		},
	},
]

const sha1 = (value: string) => new Bun.CryptoHasher("sha1").update(value).digest("hex")

function saveTree({ trees }: Repository, files: RepositoryFiles): string {
	const sha = sha1(JSON.stringify(Object.entries(files).sort()))
	trees.set(sha, files)
	return sha
}

function saveCommit({ commits }: Repository, files: RepositoryFiles, message: string, parents: string[]): string {
	const sha = sha1(`commit ${commits.size}`)
	commits.set(sha, { sha, files, message, date: new Date(), parents })
	return sha
}

function readFiles({ commits, trees }: Repository, sha: string): RepositoryFiles {
	return commits.get(sha)?.files ?? trees.get(sha) ?? {}
}

function readMain({ commits, branches }: Repository): Commit {
	return commits.get(branches.get("main")!)!
}

// move a branch forward, which starts the check of its pull request
function moveBranch(repository: Repository, branch: string, sha: string): object {
	const head = repository.branches.get(branch)
	if (head && !repository.commits.get(sha)!.parents.includes(head)) {
		throw new Error("the branch would lose a commit")
	}

	// a branch without a pull request has no check
	repository.branches.set(branch, sha)
	startPullRequestCheck(repository, branch)
	return {}
}

function findOpenPullRequest({ pullRequests }: Repository, branch: string): PullRequest | undefined {
	return pullRequests.find((pullRequest) => pullRequest.branch === branch && pullRequest.state === "open")
}

function toPullRequestReply({ branches }: Repository, { number, branch, hasAutoMerge }: PullRequest) {
	const repo = { id: repositoryId }
	return {
		number,
		node_id: String(number),
		user: { login: `${appSlug}[bot]` },
		head: { ref: branch, sha: branches.get(branch), repo },
		base: { ref: "main", repo },
		auto_merge: hasAutoMerge ? {} : null,
	}
}

function startPullRequestCheck(repository: Repository, branch: string): void {
	const pullRequest = findOpenPullRequest(repository, branch)
	if (pullRequest) {
		startCheck(repository, branch, repository.branches.get(branch)!, pullRequest.number)
	}
}

function startCheck(repository: Repository, branch: string, head: string, pr: number | null): void {
	const { checkRuns } = repository
	const slug = branch.replace(branchPrefix, "")
	checkRuns.push({ id: checkRuns.length + 1, slug, head, base: readMain(repository).sha, pr, results: null })
}

function finishChecks(repository: Repository, checkSkillEntry: CheckSkillEntry): void {
	const { branches, checkRuns, pullRequests } = repository
	for (const checkRun of checkRuns.filter(({ results }) => !results)) {
		const entries = readFolderEntries(readFolder(readFiles(repository, checkRun.head), checkRun.slug))
		checkRun.results = entries.map((entry) => ({
			id: entry.id,
			digest: skillDigest(entry),
			...checkSkillEntry(entry, checkRun.pr === null),
		}))
	}

	// merge a pull request only if the newest check of its head passed as a whole
	for (const pullRequest of pullRequests.filter(({ state, hasAutoMerge }) => state === "open" && hasAutoMerge)) {
		const checkRun = checkRuns.findLast(({ head }) => head === branches.get(pullRequest.branch))
		if (checkRun?.results?.every(({ status }) => status === "passed")) {
			mergePullRequest(repository, pullRequest)
		}
	}
}

// merge a pull request as one commit, delete its branch and start the check of main
function mergePullRequest(repository: Repository, pullRequest: PullRequest): void {
	const { number, branch, title } = pullRequest
	const folder = `skills/${branch.replace(branchPrefix, "")}/`
	const mainCommit = readMain(repository)
	const files = Object.fromEntries([
		...Object.entries(mainCommit.files).filter(([path]) => !path.startsWith(folder)),
		...Object.entries(readFiles(repository, repository.branches.get(branch)!)).filter(([path]) =>
			path.startsWith(folder),
		),
	])

	// close it before the check of main starts
	const sha = saveCommit(repository, files, `${title} (#${number})`, [mainCommit.sha])
	repository.branches.set("main", sha)
	repository.branches.delete(branch)
	pullRequest.state = "merged"
	startCheck(repository, branch, sha, null)
}

// read a finished check through the publisher's own validation of a report
async function readFinishedCheck(repository: Repository, target: Parameters<typeof readSkillChecks>[1]) {
	const checkRun = repository.checkRuns.findLast(({ head, pr }) => head === target.head && pr === target.pr)
	if (!checkRun?.results) {
		return null
	}
	const { id: run, slug, head, base, pr, results } = checkRun
	const workflowRun = { repository: repositoryId, run, attempt: 1 }
	const report = {
		...workflowRun,
		event: pr ? "pull_request" : "push",
		pr,
		head,
		base,
		toolchain: "bun-1.4.4-ts-5.9.3",
		reports: [{ slug, tree: skillDigest(readFolder(readFiles(repository, head), slug)), results }],
	}

	// a job is green only if each of its changes passed
	const success = results.every(({ status }) => status === "passed")
	return validateSkillReport(report, { ...target, ...workflowRun, success })
}

function readFolder(files: RepositoryFiles, slug: string): RepositoryFiles {
	return Object.fromEntries(Object.entries(files).filter(([path]) => path.startsWith(`skills/${slug}/`)))
}

// join each change with its check, which the folder keeps in a file of its own
function readFolderEntries(folder: RepositoryFiles): SkillEntry[] {
	return Object.keys(folder)
		.filter((path) => path.includes("/entries/"))
		.map((path) => ({
			...JSON.parse(folder[path]!),
			check: JSON.parse(folder[path.replace("/entries/", "/checks/")]!),
		}))
}

function listTree(files: RepositoryFiles) {
	const folders = Object.keys(files).flatMap((path) => {
		const folderNames = path.split("/").slice(0, -1)
		return folderNames.map((_, i) => folderNames.slice(0, i + 1).join("/"))
	})

	// list each folder once, then each file with the name that Git gives its bytes
	return [
		...[...new Set(folders)].map((path) => ({ path, mode: "040000", type: "tree", sha: sha1(path) })),
		...Object.entries(files).map(([path, content]) => ({
			path,
			mode: "100644",
			type: "blob",
			sha: sha1(`blob ${Buffer.byteLength(content)}\0${content}`),
		})),
	]
}

// find the newest commit of main that changed a folder
function findLastChange(repository: Repository, folder: string): string {
	const slug = folder.replace("skills/", "")
	const digestAt = (commit: Commit) => skillDigest(readFolder(commit.files, slug))

	// go back until the parent has other files
	let commit = readMain(repository)
	let parent = repository.commits.get(commit.parents[0] ?? "")
	while (parent && digestAt(parent) === digestAt(commit)) {
		commit = parent
		parent = repository.commits.get(commit.parents[0] ?? "")
	}
	return commit.sha
}

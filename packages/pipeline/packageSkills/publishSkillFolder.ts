import { type SkillEntry, toSkillSlug } from "@carlnotes/contracts/packageSkills"
import { github, PublicationWait, type SkillAccess } from "@carlnotes/server/skillGithub"
import { z } from "zod"
import { skillDigest } from "./renderSkillFiles"
import { renderSkillPublication } from "./renderSkillPublication"
import { readSkillChecks } from "./skillCheckReport"

const sha = z.string().regex(/^[a-f0-9]{40}$/)
const ref = z.object({ object: z.object({ sha }) })
const commit = z.object({ sha })
const tree = z.object({
	truncated: z.literal(false),
	tree: z.array(z.object({ path: z.string(), mode: z.string(), type: z.string(), sha })),
})
const pull = z.object({
	number: z.number().positive().int(),
	node_id: z.string(),
	user: z.object({ login: z.string() }),
	head: z.object({ sha, ref: z.string(), repo: z.object({ id: z.number() }) }),
	base: z.object({ ref: z.literal("main"), repo: z.object({ id: z.number() }) }),
	auto_merge: z.unknown().nullable(),
})
type SkillPullRequest = z.infer<typeof pull>
type SkillFolderFiles = Record<string, string>
type GitTree = Record<string, string>
type SkillPublishTarget = {
	topicId: string | null
	name: string
	entries: SkillEntry[]
	missingChangeCount?: number
	previousHead: string | null
	confirmed?: string | null
	invalidate?: () => Promise<void>
	beforeWrite: (move?: { from: string | null; to: string }) => Promise<void>
}
const checkName = "Verify package skills"

export function skillBranchFor(name: string): string {
	const slug = toSkillSlug(name)
	if (!/^[a-z0-9-]{1,64}$/.test(slug)) {
		throw Error("Bad package")
	}
	return `publish/${slug}`
}
// Build copy from counts and the verified citations alone.
export function skillPullRequestText(name: string, entries: SkillEntry[]) {
	const citations = [...new Set(entries.map((row) => row.source))].sort()
	return {
		title: `Update ${name} skill`,
		body: [`Package entries in this proposal: ${entries.length}`, ...citations].join("\n"),
	}
}

/** Compare exact Git blob identifiers without interpreting repository content. */
export function diffSkillFolder(current: GitTree, files: SkillFolderFiles, slug: string) {
	const paths = new Set([...Object.keys(current), ...Object.keys(files)])
	return [...paths].sort().flatMap((path) => {
		const relative = path.slice(`skills/${slug}/`.length)
		// Restrict additions and deletions to canonical package paths.
		if (
			!path.startsWith(`skills/${slug}/`) ||
			!/^(?:SKILL\.md|coverage\.json|references\/changes-[1-7]\.md|(?:checks|entries)\/[a-z0-9-]{1,64}\.json)$/.test(
				relative,
			)
		) {
			throw Error("Foreign path")
		}
		// Skip byte-identical blobs.
		const content = files[path]
		if (
			content !== undefined &&
			current[path] ===
				new Bun.CryptoHasher("sha1").update(`blob ${Buffer.byteLength(content)}\0${content}`).digest("hex")
		) {
			return []
		}
		// Represent a removal with a null blob SHA.
		return [{ path, mode: "100644", type: "blob", ...(content === undefined ? { sha: null } : { content }) }]
	})
}

async function skillFolderAt(access: SkillAccess, head: string, slug: string): Promise<GitTree> {
	const listing = tree.parse(await github(access, `/git/trees/${head}?recursive=1`))
	const result: GitTree = {}
	for (const item of listing.tree) {
		// Reject symlinks in each ancestor of the package folder.
		if (item.path === "skills" || item.path === `skills/${slug}`) {
			if (!isDirectory(item)) {
				throw Error("Bad parent")
			}
			continue
		}
		// Leave every unrelated package alone.
		if (!item.path.startsWith(`skills/${slug}/`)) {
			continue
		}
		if (
			item.type === "tree" &&
			item.mode === "040000" &&
			["entries", "checks", "references"].includes(item.path.slice(`skills/${slug}/`.length))
		) {
			// Skip the allowed subdirectories.
			continue
		}
		if (item.type !== "blob" || item.mode !== "100644" || item.path in result) {
			throw Error("Unexpected folder")
		}
		// Remember only regular files.
		result[item.path] = item.sha
	}
	return result
}
async function skillBranchHead(access: SkillAccess, branch: string) {
	const response = await github(access, `/git/ref/heads/${branch}`, "GET", undefined, true)
	return response ? ref.parse(response).object.sha : null
}

export async function enableSkillAutoMerge(access: SkillAccess, pr: SkillPullRequest) {
	const rules = z
		.array(z.object({ type: z.string(), parameters: z.record(z.string(), z.unknown()).optional() }))
		.parse(await github(access, "/rules/branches/main"))
	// Read required checks across all matching rulesets.
	const checks = rules
		.filter((rule) => rule.type === "required_status_checks")
		.flatMap((rule) =>
			z
				.array(z.object({ context: z.string(), integration_id: z.number().nullable() }))
				.parse(rule.parameters?.required_status_checks ?? []),
		)
	// Require the Actions integration and the default branch rules.
	if (
		!rules.some((r) => r.type === "pull_request") ||
		!rules.some((r) => r.type === "non_fast_forward") ||
		!checks.some((c) => c.context === checkName && c.integration_id === 15368)
	) {
		throw new PublicationWait("Require pull requests, the GitHub Actions check and block force pushes")
	}
	// Preserve an existing auto-merge request.
	if (pr.auto_merge) {
		return
	}
	// Ask GitHub to auto-merge only this head after its required checks pass.
	const query =
		"mutation Enable($input:EnablePullRequestAutoMergeInput!){enablePullRequestAutoMerge(input:$input){pullRequest{autoMergeRequest{enabledAt}}}}"
	const response = await github(access, "/graphql", "POST", {
		query,
		variables: { input: { pullRequestId: pr.node_id, expectedHeadOid: pr.head.sha, mergeMethod: "SQUASH" } },
	})
	if (
		!z
			.object({
				errors: z.never().optional(),
				data: z.object({
					enablePullRequestAutoMerge: z.object({
						pullRequest: z.object({ autoMergeRequest: z.object({ enabledAt: z.string() }) }),
					}),
				}),
			})
			.safeParse(response).success
	) {
		throw new PublicationWait("GitHub refused auto-merge. Check Allow auto-merge and required checks")
	}
}

export async function publishSkillFolder(
	access: SkillAccess,
	{
		name: packageKey,
		topicId,
		entries,
		missingChangeCount,
		previousHead,
		beforeWrite,
		confirmed,
		invalidate,
	}: SkillPublishTarget,
) {
	const branch = skillBranchFor(packageKey)
	const slug = toSkillSlug(packageKey)
	const files = renderSkillPublication(packageKey, entries, topicId, missingChangeCount)
	const base = await skillBranchHead(access, "main")
	if (!base) {
		throw new PublicationWait("Push the trusted bootstrap to main first")
	}
	// Read the immutable base before proposing changes.
	const defaultFiles = await skillFolderAt(access, base, slug)
	// Withdraw a changed default folder until its new proof arrives.
	if (
		confirmed &&
		confirmed !== base &&
		invalidate &&
		skillDigest(defaultFiles) !== skillDigest(await skillFolderAt(access, confirmed, slug))
	) {
		// Invalidate only the assignment read for this reconciliation.
		await beforeWrite()
		await invalidate()
		throw new PublicationWait("Waiting for proof of the changed default folder")
	}
	const target = { slug, tree: skillDigest(files), entries }
	let { pr, head } = await managedSkillPullRequest(access, branch, base, previousHead)
	// Require a default-push check at the last commit touching these exact bytes.
	if (!diffSkillFolder(defaultFiles, files, slug).length) {
		// Close a proposal whose remaining candidates already match main.
		if (pr) {
			await beforeWrite()
			await github(access, `/pulls/${pr.number}`, "PATCH", { state: "closed" })
		}
		// Confirm a withdrawal from the immutable default tree even after the branch disappears.
		if (!entries.length) {
			if ((await skillBranchHead(access, "main")) !== base) {
				throw new PublicationWait("Default branch moved during withdrawal")
			}
			return { base, head, pr: null, confirmed: null, checks: null, blocker: null }
		}
		return confirmSkillHead(access, base, head, slug, files, entries, confirmed)
	}
	// Write only a nonempty difference from main.
	const updated = await updateSkillBranch(access, {
		pr,
		head,
		branch,
		base,
		slug,
		files,
		defaultFiles,
		name: packageKey,
		entries,
		beforeWrite,
	})
	pr = updated.pr
	head = updated.head
	const changes = updated.changes
	// Verify the assignment again before enabling GitHub's automatic merge.
	await beforeWrite()
	// Persist the open PR even on an auto-merge refusal.
	let blocker: string | null = null
	try {
		await enableSkillAutoMerge(access, pr)
	} catch (error) {
		blocker = error instanceof PublicationWait ? error.message : "Auto-merge unavailable"
	}
	// Poll only the workflow for this exact head.
	const checks = changes.length ? null : await readSkillChecks(access, { ...target, pr: pr.number, head })
	return { base, head, pr: pr.number, confirmed: null, checks, blocker }
}

function isDirectory(item: { mode: string; type: string }): boolean {
	return item.type === "tree" && item.mode === "040000"
}

async function managedSkillPullRequest(access: SkillAccess, branch: string, base: string, previousHead: string | null) {
	// Rediscover only this App's own pull request.
	const rows = z
		.array(pull)
		.max(1)
		.parse(await github(access, `/pulls?state=open&base=main&head=carlnotes:${encodeURIComponent(branch)}`))
	const pr = rows[0]
	const head = await skillBranchHead(access, branch)
	// Require the App's PR and the selected repository on both sides.
	if (
		pr &&
		(pr.user.login !== `${access.slug}[bot]` ||
			pr.head.ref !== branch ||
			pr.head.sha !== head ||
			// Refuse forks and redirected targets.
			pr.head.repo.id !== access.id ||
			pr.base.repo.id !== access.id)
	) {
		throw new PublicationWait("Unexpected pull request owner or head")
	}
	// Prevent writes to a branch without an ownership record.
	if (head && !previousHead?.split(":").includes(head) && !pr && head !== base) {
		throw new PublicationWait("Unrecognized publication branch")
	}

	return { pr, head }
}

async function confirmSkillHead(
	access: SkillAccess,
	base: string,
	head: string | null,
	slug: string,
	files: SkillFolderFiles,
	entries: SkillEntry[],
	confirmed?: string | null,
) {
	const target = { slug, tree: skillDigest(files), entries }
	// Read the most recent commit that touched this package.
	const [landed] = z.array(commit).parse(await github(access, `/commits?sha=${base}&path=skills/${slug}&per_page=1`))
	if (!landed || diffSkillFolder(await skillFolderAt(access, landed.sha, slug), files, slug).length) {
		throw new PublicationWait("Waiting for default branch readback")
	}
	// Reuse the stored proof only when the last modifying commit and every byte still match.
	if (confirmed === landed.sha && base === (await skillBranchHead(access, "main"))) {
		return { base, head, pr: null, confirmed, checks: null, blocker: null }
	}
	// Match its successful push result and recheck the tip.
	const checks = await readSkillChecks(access, { ...target, head: landed.sha, pr: null })
	if (
		!checks ||
		checks.results.some((row) => row.status !== "passed") ||
		// Confirm the default branch still points to the exact tree we read.
		base !== (await skillBranchHead(access, "main"))
	) {
		throw new PublicationWait("Waiting for successful main verification")
	}
	return { base, head, pr: null, checks, confirmed: landed.sha, blocker: null }
}

async function updateSkillBranch(
	access: SkillAccess,
	{
		pr,
		head,
		branch,
		base,
		slug,
		files,
		defaultFiles,
		name,
		entries,
		beforeWrite,
	}: {
		pr: SkillPullRequest | undefined
		head: string | null
		branch: string
		base: string
		slug: string
		files: SkillFolderFiles
		defaultFiles: GitTree
		name: string
		entries: SkillEntry[]
		beforeWrite: SkillPublishTarget["beforeWrite"]
	},
) {
	// Change this package's files only, including exact deletions.
	const parent = pr && head ? head : base
	const existing = parent !== base ? await skillFolderAt(access, parent, slug) : defaultFiles
	const changes = diffSkillFolder(existing, files, slug)
	if (changes.length) {
		await beforeWrite()
		const parentCommit = z.object({ tree: commit }).parse(await github(access, `/git/commits/${parent}`))
		const created = commit.parse(
			await github(access, "/git/trees", "POST", { base_tree: parentCommit.tree.sha, tree: changes }),
		)
		const next = commit.parse(
			await github(access, "/git/commits", "POST", {
				tree: created.sha,
				parents: head && parent !== head ? [parent, head] : [parent],
				message: skillPullRequestText(name, entries).title,
			}),
		)
		// Reject concurrent branch changes before moving the ref.
		if (head !== (await skillBranchHead(access, branch))) {
			throw new PublicationWait("Publication branch moved")
		}
		// Persist the intended head before the first ref change can succeed remotely.
		await beforeWrite({ from: head, to: next.sha })
		if (head) {
			await github(access, `/git/refs/heads/${branch}`, "PATCH", { sha: next.sha, force: false })
		} else {
			await github(access, "/git/refs", "POST", { ref: `refs/heads/${branch}`, sha: next.sha })
		}
		// Keep the newly written head for the PR.
		head = next.sha
	}
	if (!head) {
		throw Error("No managed head")
	}
	// Check the assignment once more before changing the PR.
	await beforeWrite()
	if (!pr) {
		pr = pull.parse(
			await github(access, "/pulls", "POST", { head: branch, base: "main", ...skillPullRequestText(name, entries) }),
		)
	} else if (changes.length) {
		pr = pull.parse(await github(access, `/pulls/${pr.number}`, "PATCH", skillPullRequestText(name, entries)))
	}
	// Verify the returned branch and author.
	validateSkillPullRequest(pr, head, access)

	return { pr, head, changes }
}

function validateSkillPullRequest(pr: SkillPullRequest, head: string, access: SkillAccess): void {
	if (pr.head.sha !== head || pr.head.repo.id !== access.id || pr.user.login !== `${access.slug}[bot]`) {
		throw new PublicationWait("Pull request head changed")
	}
}

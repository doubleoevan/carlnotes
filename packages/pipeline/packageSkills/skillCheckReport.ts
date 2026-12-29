import { inflateRawSync } from "node:zlib"
import type { SkillEntry } from "@carlnotes/contracts/packageSkills"
import { artifactBytes, github, PublicationWait, type SkillAccess } from "@carlnotes/server/skillGithub"
import { z } from "zod"
import { readZipEntries, toZipEntryRecord } from "../attachZip"
import { toVersionRules } from "../inspections/packageVersions"
import { skillDigest } from "./renderSkillFiles"

const commitSha = z.string().regex(/^[a-f0-9]{40}$/)
const observedValue = z
	.string()
	.min(1)
	.max(512)
	.refine((sample) => Array.from(sample).every((character) => character.charCodeAt(0) >= 32))
const releaseObservation = z.strictObject({
	version: z.string(),
	bad: observedValue,
	good: observedValue.nullable(),
	passed: z.boolean(),
})
const checkResult = z.strictObject({
	id: z.string(),
	digest: z.string(),
	versions: z.array(z.string()).max(3),
	status: z.enum(["passed", "failed", "unrun"]),
	at: z.string().optional(),
	observations: z.array(releaseObservation).max(3).optional(),
})
const checkReport = z.strictObject({
	repository: z.number(),
	run: z.number(),
	attempt: z.number(),
	event: z.string(),
	pr: z.number().nullable(),
	head: commitSha,
	base: commitSha,
	toolchain: z.literal("bun-1.4.4-ts-5.9.3"),
	reports: z.array(z.strictObject({ slug: z.string(), tree: z.string(), results: z.array(checkResult) })),
})
const checkWorkflow = z.object({
	id: z.number(),
	path: z.literal(".github/workflows/verify.yml"),
	state: z.literal("active"),
})
const workflowRuns = z.object({
	workflow_runs: z.array(
		z.object({
			id: z.number(),
			head_sha: commitSha,
			workflow_id: z.number(),
			run_attempt: z.number(),
			event: z.string(),
			status: z.string(),
			conclusion: z.string().nullable(),
			head_repository: z.object({ id: z.number() }),
			pull_requests: z
				.array(z.object({ number: z.number(), head: z.object({ sha: commitSha }), base: z.object({ sha: commitSha }) }))
				.optional(),
		}),
	),
})
const workflowArtifacts = z.object({
	artifacts: z.array(z.object({ id: z.number(), name: z.string(), expired: z.boolean(), size_in_bytes: z.number() })),
})

type SkillCheckTarget = { head: string; slug: string; tree: string; pr: number | null; entries: SkillEntry[] }
type SkillCheckReceipt = SkillCheckTarget & {
	expectedBase?: string
	repository: number
	run: number
	attempt: number
	success: boolean
}

/** Reject stale attempts, mixed trees, duplicate results and silent omissions. */
export function validateSkillReport(raw: unknown, expected: SkillCheckReceipt) {
	const data = checkReport.parse(raw)
	const event = expected.pr ? "pull_request" : "push"
	const folders = data.reports.filter((row) => row.slug === expected.slug)
	const folder = folders[0]
	// Match the exact invocation before checking the entry digests.
	if (
		data.repository !== expected.repository ||
		data.run !== expected.run ||
		data.attempt !== expected.attempt ||
		data.event !== event ||
		data.pr !== expected.pr ||
		data.head !== expected.head ||
		(expected.expectedBase !== undefined && data.base !== expected.expectedBase) ||
		// Require one complete result set for this folder.
		folders.length !== 1 ||
		!folder ||
		folder.tree !== expected.tree ||
		folder.results.length !== expected.entries.length
	) {
		throw Error("Wrong proof")
	}
	// A green check needs exact positive evidence for every entry.
	for (const entry of expected.entries) {
		const rows = folder.results.filter((row) => row.id === entry.id)
		const row = rows[0]
		if (!row || rows.length !== 1 || row.digest !== skillDigest(entry)) {
			throw Error("Wrong entry")
		}
		validateCheckedVersions(row, entry)
	}
	// Reject disagreement between the job and the report.
	if (expected.success !== folder.results.every((row) => row.status === "passed")) {
		throw Error("Inconsistent conclusion")
	}
	return { run: expected.run, results: folder.results }
}

function validateCheckedVersions(row: z.infer<typeof checkResult>, entry: SkillEntry): void {
	const { compareVersions, isStableVersion } = toVersionRules(entry.registry)
	const observations = row.observations
	// Match observations in order and require the first mismatch at the reported release.
	if (
		observations &&
		(row.status !== "failed" ||
			observations.length !== row.versions.length ||
			// Tie each value to the same position in the release list.
			observations.some((sample, i) => sample.version !== row.versions[i]) ||
			observations.find((sample) => !sample.passed)?.version !== row.at)
	) {
		throw Error("Wrong check observations")
	}
	// Keep unavailable checks out of the repair path.
	if (row.status === "unrun") {
		return
	}
	// Require both endpoints and any reported counterexample.
	if (
		!row.versions.includes(entry.checkedThrough) ||
		!row.versions.includes(entry.range.slice(2).split(" ")[0]!) ||
		new Set(row.versions).size !== row.versions.length ||
		(entry.changedAt &&
			!row.versions.some((version) => isStableVersion(version) && compareVersions(version, entry.changedAt!) < 0)) ||
		// Require the first release and any observed failure.
		(entry.changedAt && !row.versions.includes(entry.changedAt)) ||
		(row.status === "failed" && (!row.at || !row.versions.includes(row.at)))
	) {
		throw Error("Wrong release")
	}
}

// Require the entire .github directory to match the trusted base.
export function githubDirectoryTreeSha(tree: unknown) {
	const root = z
		.object({
			truncated: z.literal(false),
			tree: z.array(z.object({ path: z.string(), type: z.string(), sha: commitSha })),
		})
		.parse(tree)
	const githubDirectory = root.tree.find((item) => item.path === ".github" && item.type === "tree")
	if (!githubDirectory) {
		throw new PublicationWait("Missing verification workflow")
	}
	return githubDirectory.sha
}

async function verifySkillWorkflow(access: SkillAccess, base: string, head: string) {
	// Compare immutable root trees without reading any package or contributor-controlled workflow code.
	const [baseTreeSha, headTreeSha] = await Promise.all(
		[base, head].map(async (commit) => githubDirectoryTreeSha(await github(access, `/git/trees/${commit}`))),
	)
	if (baseTreeSha !== headTreeSha) {
		throw new PublicationWait("Verification workflow differs from the trusted base")
	}
}

/** Fetch the latest verified workflow attempt and one bounded JSON artifact. */
export async function readSkillChecks(access: SkillAccess, target: SkillCheckTarget) {
	const event = target.pr ? "pull_request" : "push"
	const check = checkWorkflow.parse(await github(access, "/actions/workflows/verify.yml"))
	const [run] = workflowRuns.parse(
		await github(access, `/actions/workflows/${check.id}/runs?event=${event}&head_sha=${target.head}&per_page=1`),
	).workflow_runs
	if (run?.status !== "completed") {
		return null
	}
	// Bind the run to the configured workflow and repository.
	if (
		run.event !== event ||
		run.head_sha !== target.head ||
		run.head_repository.id !== access.id ||
		run.workflow_id !== check.id ||
		// Accept only a finished verdict.
		!["success", "failure"].includes(run.conclusion ?? "")
	) {
		throw new PublicationWait("Waiting for a completed verification")
	}
	// Bind the PR report to the base recorded for this run, even if other packages merged later.
	const pull = run.pull_requests?.find((item) => item.number === target.pr && item.head.sha === target.head)
	if (target.pr && !pull) {
		throw new PublicationWait("Waiting for a matching pull request run")
	}
	if (pull) {
		await verifySkillWorkflow(access, pull.base.sha, target.head)
	}
	// Download exactly the artifact written by that attempt.
	const name = `skill-results-${run.id}-${run.run_attempt}`
	const matching = workflowArtifacts
		.parse(await github(access, `/actions/runs/${run.id}/artifacts?per_page=100`))
		.artifacts.filter((row) => row.name === name)
	const artifact = matching[0]
	// Exclude expired, ambiguous or oversized downloads.
	if (matching.length !== 1 || !artifact || artifact.expired || artifact.size_in_bytes > 512000) {
		throw new PublicationWait("Missing verification report")
	}
	const zip = await artifactBytes(access, artifact.id)
	const entries = readZipEntries(zip)
	const entry = entries[0]
	// Read one regular result and never extract archive paths.
	if (
		entries.length !== 1 ||
		entry?.name !== "report.json" ||
		entry.unpackedByteSize > 512000 ||
		![0, 8].includes(entry.compressionMethod)
	) {
		// Reject unsupported encodings.
		throw Error("Invalid artifact")
	}
	// Never write archive paths to disk.
	const bytes = Buffer.concat(toZipEntryRecord(zip, entry).slice(1))
	const raw = entry.compressionMethod === 0 ? bytes : inflateRawSync(bytes, { maxOutputLength: 512000 })
	if (raw.length !== entry.unpackedByteSize) {
		throw Error("Invalid report length")
	}
	return validateSkillReport(JSON.parse(new TextDecoder().decode(raw)), {
		...target,
		expectedBase: pull?.base.sha,
		repository: access.id,
		run: run.id,
		attempt: run.run_attempt,
		success: run.conclusion === "success",
	})
}

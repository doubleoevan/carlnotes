import type { InspectionKind } from "@carlnotes/contracts/enums"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import {
	fenceRepositoryText,
	fenceUntrusted,
	toStablePromptIdentity,
	writePrompt,
} from "@carlnotes/models/prompts/write"
import { evidenceDigest } from "./inspectionFileNotes"
import { inspectionVerdictRules } from "./inspectionFindingPrompts"
import { toFindingReportSchema } from "./inspectionFindingReports"
import type { ReviewGroup, SkillPair } from "./inspectionSkillPlan"
import { toJsonSchema } from "./snapshotReadTools"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// Capture the effective policy before looking up any reusable pair.
export async function skillReviewPrompts(kind: InspectionKind, components = false, hasSwift = false) {
	const [background, task] = await Promise.all([
		fetchPromptTemplate("inspection-skill-background"),
		fetchPromptTemplate("review-inspection-skill"),
	])
	const verdicts = kind === "upgrades" ? undefined : await inspectionVerdictRules(kind, components, hasSwift)
	const rules = verdicts?.verdictBlock ?? ""
	const checks = verdicts?.checks ?? "reviewPackageChange (stackHealth)"
	const schema = JSON.stringify(toJsonSchema(toFindingReportSchema(kind)))
	const policy = evidenceDigest([background.template, task.template, rules, checks, schema, "verified-site-v1"])
	return { background: background.template, task: task.template, rules, checks, schema, policy, kind }
}

export function entryRows(pairs: SkillPair[]) {
	return pairs.map(({ reference, publication, target }, index) => {
		const { packageName, installedPackageVersion, range, api, why, fix } = reference
		return [
			index,
			packageName,
			installedPackageVersion,
			target ?? null,
			range,
			api,
			publication.entry.lookFor,
			why,
			fix,
		]
	})
}

export function skillReviewMessage(
	group: ReviewGroup,
	prompts: Awaited<ReturnType<typeof skillReviewPrompts>>,
	findings: VerifiedInspectionFinding[],
) {
	const { kind, rules, checks, schema } = prompts
	const entries = JSON.stringify(entryRows(group.files[0]?.pairs ?? []))
	const nonce = crypto.randomUUID()
	const system = writePrompt(prompts.background, {}, { entries: fenceUntrusted(entries, nonce) })
	// Send masked text with stable line numbers and no private placeholder dictionary.
	const files = group.files.map(({ path, text, note }, index) => {
		const issues = findings
			.filter((finding) => finding.filePath === path)
			.map(({ focusLine, findingType, severity, mechanism, fix }) => ({
				focusLine,
				findingType,
				severity,
				mechanism,
				fix,
			}))
		const leads = note?.leads.filter((lead) => lead.kind === kind)
		return [
			JSON.stringify({ index, path, facts: note?.facts, leads, issues }),
			...text.split("\n").map((line, lineIndex) => `${String(lineIndex + 1)} ${line}`),
		].join("\n")
	})
	const content = writePrompt(
		prompts.task,
		{},
		{ files: fenceRepositoryText(files.join("\n\n"), nonce), kind, rules, checks, schema },
	)
	return { system, content, identity: evidenceDigest(toStablePromptIdentity(`${system}\n${content}`)) }
}

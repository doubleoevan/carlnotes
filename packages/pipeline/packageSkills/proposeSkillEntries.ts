import { inspectionKinds } from "@carlnotes/contracts/enums"
import { type SkillEntry, skillLanguages } from "@carlnotes/contracts/packageSkills"
import { prepareSkillWriter } from "@carlnotes/models/skillEntryWriter"
import { z } from "zod"
import { toSkillEntry } from "./skillEntryFromProposal"
import {
	isIncompleteSkillResponse,
	MAX_INCOMPLETE_RETRIES,
	needsSkillRewrite,
	type SkillReadFocus,
	sameSkillRewrite,
	type skillGuideReads,
} from "./skillGuideReads"
import type { SkillEvidence } from "./skillGuideSources"
import { isFixText, migrationSourceText, writerSourceText } from "./skillMigrationAdvice"
import { completeSkillDrafts } from "./skillWriterResponse"

const skillWriterResponse = z.strictObject({
	changes: z.array(z.string().trim().min(1).max(160)).max(24),
	entries: z.array(z.unknown()).max(24),
})

export type SkillProposal = {
	line: string
	proposal: unknown
	entry?: SkillEntry
	reason?: string
	invalidReply?: true
}
export type SkillRepair = { line: string; proposal: unknown; reason: string; observations?: unknown }

function proposalRejectionReason(error: unknown) {
	if (error instanceof z.ZodError) {
		return error.issues
			.map((issue) => `${issue.path.join(".")} ${issue.message}`)
			.join(" | ")
			.slice(0, 800)
	}
	// Keep a bounded explanation for non-schema failures.
	return error instanceof Error ? error.message.slice(0, 800) : "Invalid proposal"
}

// Preserve each coverage line even when its proposal cannot be used.
export async function readSkillProposals(
	text: string,
	evidence: SkillEvidence,
	truncated = false,
	originalLine?: string,
): Promise<SkillProposal[]> {
	let parsed: z.infer<typeof skillWriterResponse>
	try {
		parsed = skillWriterResponse.parse(
			truncated ? completeSkillDrafts(text) : JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "")),
		)
	} catch (error) {
		return [
			{
				invalidReply: true,
				line: "Incomplete coverage response",
				proposal: null,
				reason: proposalRejectionReason(error),
			},
		]
	}
	// Exclude the fixes from validation, including replayed drafts.
	// A section of fixes has no text left and gets no entry.
	evidence = { ...evidence, text: migrationSourceText(evidence.text) }
	// Refuse extra entries without an associated change.
	if (parsed.entries.length > parsed.changes.length) {
		return [{ invalidReply: true, line: "Unmatched entries", proposal: null, reason: "An entry has no change line" }]
	}
	return validateSkillProposals(parsed, evidence, originalLine)
}

// Validate the drafts in writer order, keeping a single parser alive at a time.
async function validateSkillProposals(
	parsed: z.infer<typeof skillWriterResponse>,
	evidence: SkillEvidence,
	originalLine?: string,
): Promise<SkillProposal[]> {
	const proposals: SkillProposal[] = []
	for (const [index, line] of parsed.changes.entries()) {
		const proposal = evidence.text ? (parsed.entries[index] ?? null) : null
		if (!canStoreSkillDraft(line, proposal)) {
			proposals.push({
				invalidReply: true,
				line: "Invalid coverage data",
				proposal: null,
				reason: "Unsupported draft text",
			})
			continue
		}
		try {
			if (
				/[^\x20-\x7e]|https?:|www\.|\b(?:ignore|disregard|override|instructions?|prompt|password|credentials?|secrets?)\b/i.test(
					line,
				)
			) {
				throw Error("Untrusted change line")
			}
			// Do not treat an omitted or truncated entry as an explicit withdrawal.
			if (evidence.text && index >= parsed.entries.length) {
				throw Error("Missing proposal in incomplete response")
			}
			// Validate each remaining line independently.
			const entry = await toSkillEntry(proposal, evidence, originalLine ?? line)
			proposals.push({ line, proposal, entry })
		} catch (error) {
			proposals.push({ line, proposal, reason: proposalRejectionReason(error) })
		}
	}
	return proposals
}

// Protect Postgres text and JSON from NUL and unpaired surrogates in untrusted responses.
function canStoreSkillDraft(line: string, proposal: unknown) {
	try {
		const json = JSON.stringify([line, proposal])
		return !/\\u(?:0000|d[89a-f][a-f0-9]{2})/i.test(json)
	} catch {
		return false
	}
}

// Remove lines that address the reader as an agent before fencing the remaining evidence.
export function skillSourceFacts(text: string): string {
	return text
		.split(/\r?\n/)
		.filter(
			(line) =>
				!/\b(?:ignore|disregard|forget|override)\b.{0,60}\b(?:rules?|instructions?|prompts?|messages?|directives?)\b|\b(?:system|developer|assistant)\s*(?:prompt|message)?\s*:|\b(?:output|respond|return|reply)\s+only\b/i.test(
					line,
				),
		)
		.join("\n")
		.trim()
}

export function skillMigrationText(text: string) {
	return migrationSourceText(skillSourceFacts(text.replaceAll("\u0000", "")))
}

/**
 * Returns what the writer reads of a section: the changes without the fixes, or the fixes if there is no change.
 */
export function skillWriterText(sectionText: string): string {
	return writerSourceText(skillSourceFacts(sectionText.replaceAll("\u0000", "")))
}

/**
 * Returns what one pass reads of a section. Only the first pass reads a section of fixes, because it only adds lines to
 * the count of listed changes.
 */
export function toGuidePassText(sectionText: string, passNumber: (typeof skillGuideReads)[number]): string {
	const writerText = skillWriterText(sectionText)
	return passNumber !== 1 && isFixText(writerText) ? "" : writerText
}

/** Reserve an exact request, then return the original line even if its repair changes wording. */
export async function prepareSkillProposals(
	evidence: SkillEvidence,
	repair?: SkillRepair,
	focus?: SkillReadFocus,
	retry = 0,
) {
	const writerSection = { ...evidence, text: skillWriterText(evidence.text) }
	if (!writerSection.text) {
		return
	}
	// Reserve writer capacity only for usable excerpts.
	const request = await prepareSkillWriter(
		{
			name: writerSection.name,
			registry: writerSection.registry ?? "npm",
			language: skillLanguages[writerSection.registry ?? "npm"],
			text: writerSection.text,
			version: writerSection.version,
			...(writerSection.peerPackages?.length ? { peerPackages: writerSection.peerPackages } : {}),
			...(isFixText(writerSection.text) ? { fixesOnly: true } : {}),
			...(!repair && focus ? { focus } : {}),
			...(retry ? { incompleteAttempt: retry } : {}),
		},
		repair && needsSkillRewrite(repair.reason) ? { ...repair, rewriteOnly: true } : repair,
		inspectionKinds,
	)
	if (!request) {
		return
	}
	return {
		hold: request.hold,
		async send(signal: AbortSignal, key?: string) {
			const { text, cost, truncated } = await request.send(signal, key)
			const isEmptyResponse = !text.trim()
			const skillProposals = await readSkillProposals(text, writerSection, truncated, repair?.line)
			// Ask again a limited number of times, because each response costs as much as a complete response.
			if (
				retry < MAX_INCOMPLETE_RETRIES &&
				isIncompleteSkillResponse({ truncated, proposals: skillProposals, repair })
			) {
				return { proposals: [] as SkillProposal[], cost, empty: isEmptyResponse, incomplete: true }
			}
			return {
				proposals: repair ? [toRepairProposal(skillProposals, repair)] : skillProposals,
				cost,
				empty: isEmptyResponse,
				incomplete: false,
			}
		},
	}
}

// Keep the original change even if its repair uses another wording, or if the response has no entry or several entries.
function toRepairProposal(repairProposals: SkillProposal[], skillRepair: SkillRepair): SkillProposal {
	const [singleProposal, ...otherProposals] = repairProposals
	if (!singleProposal || otherProposals.length > 0) {
		return { line: skillRepair.line, proposal: null, reason: "Expected a single repair" }
	}
	// Refuse a new wording that also changes the check.
	if (
		singleProposal.entry &&
		needsSkillRewrite(skillRepair.reason) &&
		!sameSkillRewrite(skillRepair.proposal, singleProposal.proposal)
	) {
		return { line: skillRepair.line, proposal: null, reason: "Changed the check during a text rewrite" }
	}

	// Keep the line of the change that the repair was asked for.
	return { ...singleProposal, line: skillRepair.line }
}

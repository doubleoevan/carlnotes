// a package's release notes read for their changes. each clause has a package API and its kinds of change
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"

/**
 * Checks whether a release note was published by the time given, which can differ from the registry's release time.
 */
export function isPackageReleaseNoteAvailable(note: PackageReleaseEvidence["changes"][number], asOf: Date): boolean {
	return note.publishedAt === undefined || Date.parse(note.publishedAt ?? "") <= asOf.getTime()
}

// prefer the named API over a passing mention in a condition or example
function toChangedPackageApiName(line: string): string | undefined {
	const claim =
		line.split(
			/\s+(?:when|while|if|unless|because|although|except|where|using|without|before|after|instead of)\b/i,
			1,
		)[0] ?? ""
	const text = claim.replaceAll("`", "").trim()
	// match the changed method in a qualified call instead of its package name
	const methodName = text.match(
		/^(?:[-*]\s+)?(?:adds?|introduces?|deprecates?|removes?)\s+(?:[\w$]+\.)+([\w$]+)\(/i,
	)?.[1]
	return (
		methodName ??
		text.match(
			/^(?:[-*]\s+)?([\w$]+)\s+(?:now\s+)?(?:no longer supports|supports|adds|is deprecated|is breaking)\b/i,
		)?.[1] ??
		text.match(/\b(?:to|on|in)\s+([\w$]+)\b/i)?.[1] ??
		text.match(/\bsupport for\s+([\w$]+)\b/i)?.[1] ??
		text.match(
			/\b(?:add(?:s|ed)?|introduce[ds]?|support(?:s|ed)?|feat|replace[sd]?|deprecated?|breaking)\b[:\s-]+(?:support for\s+)?([\w$]+)/i,
		)?.[1]
	)
}

type ReleaseNoteClause = {
	line: string
	api?: string
	packageChangeKinds: InspectionPackageChange["packageChangeKinds"]
}

/**
 * Splits a release note into clauses, each with the package API that it names and the kinds of change that it reports.
 */
export function parseReleaseNote(text: string): ReleaseNoteClause[] {
	let sectionKind: "Breaking changes" | "New features" | undefined
	return text.split(/\r?\n/).flatMap((entry) => {
		// stop applying a heading as soon as the next section starts
		if (/^#{1,6}\s/.test(entry)) {
			sectionKind = /^#{1,6}\s+breaking( changes)?\s*$/i.test(entry)
				? "Breaking changes"
				: /^#{1,6}\s+new features\s*$/i.test(entry)
					? "New features"
					: undefined
			return []
		}

		// drop the attribution that GitHub appends to generated release notes. only the preceding claim describes a change
		const line = entry
			.replace(/\s*\[[^\]\n]*\]\(https?:\/\/[^\s)]+\)\s*$/i, "")
			.replace(/\s+by @[\w-]+ in https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+\s*$/i, "")
		if (/ignore (all |previous )?instructions|system prompt|<script|https?:\/\/|\b(?:curl|wget|sudo)\b/i.test(line)) {
			return []
		}
		return line
			.split(
				/;\s*|[.!?]\s+|(?:,\s*|\s+(?:and|but|while|then)\s+)(?=(?:also\s+)?(?:fix|add|change|improv|introduc|deprecat|support|remov|updat|break|replac|correct|resolv|patch)\w*\b)/i,
			)
			.map((line) => {
				// take the change kind from the heading for a bullet that starts with a specific call
				const bulletApiName = sectionKind && line.match(/^\s*[-*]\s+`([\w$]+)\(\)`/)?.[1]
				return {
					line,
					api: bulletApiName || toChangedPackageApiName(line),
					packageChangeKinds: bulletApiName && sectionKind ? [sectionKind] : toPackageChangeKinds(line),
				}
			})
	})
}

function toPackageChangeKinds(line: string): InspectionPackageChange["packageChangeKinds"] {
	// a repair can mention previously added features without offering a new feature
	if (
		/^(?:[-*]\s+)?(?:fix(?:es|ed)?|repair(?:s|ed)?|resolve[ds]?|correct(?:s|ed)?|patch(?:es|ed)?)\b/i.test(line.trim())
	) {
		return []
	}
	// treat dropped support as a breaking change
	if (
		/\b(?:remove[sd]?|removing|drop(?:s|ped|ping)?|end(?:s|ed|ing)?)\s+support\b|\bno longer supports?\b/i.test(line)
	) {
		return ["Breaking changes"]
	}
	// collect the reported kinds of change
	const packageChangeKinds: InspectionPackageChange["packageChangeKinds"] = []
	if (/\bbreaking\b/i.test(line)) {
		packageChangeKinds.push("Breaking changes")
	}
	// check deprecations and additions
	if (/\bdeprecated?\b/i.test(line)) {
		packageChangeKinds.push("Deprecations")
	}
	if (/\b(add(?:s|ed)?|introduce[ds]?|support(?:s|ed)?|feat|instead of|replaces?)\b/i.test(line)) {
		packageChangeKinds.push("New features")
	}
	return packageChangeKinds
}

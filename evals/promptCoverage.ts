// account for each template explicitly so a new file never inherits coverage by pattern
export type Coverage = string[] | { reason: string }
export const promptCoverage: Record<string, Coverage> = {
	"animate-chapter-picture": {
		reason: "Judge motion on the finished clip.",
	},
	"attach-context": ["attachment-summaries"],
	"attach-image-context": ["attachment-summaries"],
	"carl-written-voice": ["updates-recap", "dashboard-ai-summary"],
	"chat-conduct": ["topic-chat", "topic-chat-tools", "topic-post-chat", "podcast-chat", "team-chat", "new-topic-chat"],
	"chat-docs-guide": [
		"topic-chat",
		"topic-chat-tools",
		"topic-post-chat",
		"podcast-chat",
		"team-chat",
		"new-topic-chat",
	],
	"chat-glossary": ["topic-chat", "topic-chat-tools", "topic-post-chat", "podcast-chat", "team-chat", "new-topic-chat"],
	"chat-new-topic": ["new-topic-chat"],
	"chat-open-new-topic": ["topic-chat", "topic-chat-tools", "topic-post-chat", "podcast-chat", "team-chat"],
	"chat-podcast-episode": ["podcast-chat"],
	"chat-preview-topic-edit": ["topic-chat-tools"],
	"chat-propose-topic-edit": ["topic-chat-tools"],
	"chat-room-turn": ["topic-chat-tools"],
	"chat-search-topic-memories": ["topic-chat", "topic-chat-tools"],
	"chat-search-web": [
		"topic-chat",
		"topic-chat-tools",
		"topic-post-chat",
		"podcast-chat",
		"team-chat",
		"new-topic-chat",
	],
	"chat-spoken": ["topic-chat", "podcast-chat"],
	"chat-team": ["team-chat"],
	"chat-topic-post": ["topic-post-chat"],
	"chat-topic": ["topic-chat", "topic-chat-tools", "topic-post-chat", "podcast-chat"],
	"check-agreement": ["new-topic-chat", "topic-chat-tools"],
	"check-inspection-access": {
		reason: "Provider access needs its own connection probe.",
	},
	"check-topic-memory-claims": ["topic-memories"],
	"confirm-topic-memory-replacements": ["review-pipeline"],
	"continue-inspection-subject": ["inspection-findings"],
	"current-day-context": [
		"review-pipeline",
		"personal-sources-scoring",
		"podcast-episode-script",
		"topic-post-discussion",
		"topic-memories",
		"inspection-findings",
	],
	"dashboard-summary-names": ["dashboard-ai-summary"],
	"grade-review-evidence": ["review-pipeline"],
	"grade-security-proof": ["inspection-findings"],
	"inspection-architecture-read": ["inspection-findings"],
	"inspection-component-findings": ["inspection-findings"],
	"inspection-page-findings": {
		reason: "No fixture holds a page problem in a project without components.",
	},
	"inspection-swift-findings": ["inspection-findings"],
	"inspection-field-notes-background": {
		reason: "No fixture proves the downstream branch with saved notes.",
	},
	"inspection-field-notes": ["inspection-field-notes"],
	"inspection-finding-pass-compaction": ["inspection-findings"],
	"inspection-finding-ranks": {
		reason: "Needs ordered severity labels.",
	},
	"inspection-finding-recheck": ["inspection-findings"],
	"inspection-finding-response": ["inspection-findings"],
	"inspection-finding-titles": {
		reason: "Paired reads have no title quality labels.",
	},
	"inspection-fix-guidance": ["inspection-findings"],
	"inspection-hot-path": ["inspection-findings"],
	"inspection-performance-controls": ["inspection-findings"],
	"inspection-performance-findings": ["inspection-findings"],
	"inspection-performance-severity": ["inspection-findings"],
	"inspection-performance-task": ["inspection-findings"],
	"inspection-podcast-episode-hosts": {
		reason: "Requires an Inspection episode with both host roles.",
	},
	"inspection-podcast-episode-outline": {
		reason: "Needs an Inspection-specific outline fixture.",
	},
	"inspection-podcast-episode-segment": {
		reason: "Needs Inspection chapters with repository evidence.",
	},
	"inspection-quality-findings": ["inspection-findings"],
	"inspection-quality-task": ["inspection-findings"],
	"inspection-recheck-evidence": ["inspection-findings"],
	"inspection-security-conduct": ["inspection-field-notes", "inspection-findings"],
	"inspection-security-findings": ["inspection-findings"],
	"inspection-security-recheck": ["inspection-findings"],
	"inspection-security-task": ["inspection-findings"],
	"inspection-server-placeholders": {
		reason: "Requires private server inputs.",
	},
	"read-inspection-files": ["inspection-findings"],
	"inspection-performance-verdicts": ["inspection-findings"],
	"inspection-quality-verdicts": ["inspection-findings"],
	"inspection-security-verdicts": ["inspection-findings"],
	"inspection-lead-session": ["inspection-findings"],
	"inspection-incomplete-verdict": ["inspection-findings"],
	"inspection-collection-growth": ["inspection-findings"],
	"inspection-authentication-evidence": ["inspection-findings"],
	"analyze-inspection-leads": ["inspection-findings"],
	"inspection-skill-background": ["inspection-findings"],
	"review-inspection-skill": ["inspection-findings"],
	"inspection-session-end": ["inspection-findings"],
	"judge-topic-memory-duplicates": ["topic-memories"],
	"moderate-user-text": ["text-moderation"],
	"outline-podcast-episode": ["podcast-episode-script"],
	"plan-picture-animation": ["review-pipeline"],
	"podcast-episode-audience": ["podcast-episode-script"],
	"podcast-episode-description-limit": ["podcast-episode-script"],
	"podcast-episode-glossary": ["podcast-episode-script"],
	"podcast-episode-hosts": ["podcast-episode-script", "podcast-chat"],
	"podcast-episode-sign-off": ["podcast-episode-script"],
	"podcast-episode-speech": ["podcast-episode-script"],
	"podcast-episode-title-limit": ["podcast-episode-script"],
	"podcast-segment-instructions": ["podcast-episode-script"],
	"podcast-segment-material": ["podcast-episode-script"],
	"podcast-show-mentions": ["podcast-episode-script"],
	"prepare-inspection-guidance": ["inspection-findings"],
	"prepare-quality-guidance": ["inspection-findings"],
	"prepare-security-guidance": ["inspection-findings"],
	"extract-skill-entries": ["package-skills"],
	"follow-package-releases": {
		reason: "It becomes the prompt of a new Skill's Topic, which its admin can edit. No model gets it alone.",
	},
	"propose-topic-memories": ["topic-memories"],
	"rank-upgrade-features": ["inspection-findings"],
	"read-inspection-subject": ["inspection-findings"],
	"read-quality-subject": ["inspection-findings"],
	"read-security-subject": ["inspection-findings"],
	"reconcile-topic-memory-claims": ["topic-memories"],
	"score-personal-source-resource": ["personal-sources-scoring"],
	"search-topic": ["search-queries"],
	"select-topic-memory-search": ["topic-memory-search"],
	"split-topic-memory": ["topic-memories"],
	"suggest-reply": ["suggested-replies"],
	"suggest-sources": ["source-suggestions"],
	"summarize-link-topic-post": ["topic-post-summary"],
	"summarize-personal-sources-context": ["personal-sources-context"],
	"scan-review-major-release": ["review-pipeline"],
	"scan-review-topic-memories": ["review-pipeline", "personal-sources-scoring"],
	"summarize-resource": ["review-pipeline"],
	"judge-resource-safety": ["review-pipeline"],
	"summarize-topic-post": ["topic-post-summary"],
	"summarize-topic-scan": ["scan-report"],
	"topic-image-limits": {
		reason: "Measure the rendered variants against both size limits.",
	},
	"topic-image-scene": ["review-pipeline"],
	"topic-image-style": {
		reason: "Compare generated still images for visual style.",
	},
	"topic-memory-as-of-claims": ["topic-memories"],
	"topic-memory-background": [
		"review-pipeline",
		"podcast-episode-script",
		"personal-sources-scoring",
		"topic-post-discussion",
	],
	"topic-memory-claim-context": ["topic-memories"],
	"topic-memory-claim-dates": ["topic-memories"],
	"topic-memory-claim-rules": ["topic-memories"],
	"topic-post-discussion-comments-and-note": ["topic-post-discussion"],
	"topic-post-discussion-instructions": ["topic-post-discussion"],
	"topic-post-discussion-length": ["topic-post-discussion"],
	"topic-post-discussion-numbers": ["topic-post-discussion"],
	"topic-post-discussion-opening": ["topic-post-discussion"],
	"topic-post-discussion-opinions": ["topic-post-discussion"],
	"topic-post-summary-length": ["topic-post-summary"],
	"topic-post-summary-voice": ["topic-post-summary"],
	"topic-video-image-style": {
		reason: "Inspect the chapter illustration in its film.",
	},
	"updates-recap": ["updates-recap"],
	"write-dashboard-ai-summary": ["dashboard-ai-summary"],
	"write-link-topic-post-discussion": ["topic-post-discussion"],
	"write-platform-dashboard-ai-summary": ["dashboard-ai-summary"],
	"write-podcast-episode-segment": ["podcast-episode-script"],
	"write-topic-post-discussion": ["topic-post-discussion"],
}
// put calibration first, then historical misses, new decisions and remaining measurements
export const promptfooSuites = [
	"grader-calibration",
	"suggested-replies",
	"new-topic-chat",
	"topic-chat-tools",
	"team-chat",
	"attachment-summaries",
	"dashboard-ai-summary",
	"topic-post-summary",
	"podcast-episode-script",
	"topic-post-discussion",
	"search-queries",
	"podcast-chat",
	"topic-chat",
	"updates-recap",
	"scan-report",
	"topic-post-chat",
	"text-moderation",
	"topic-memory-search",
	"personal-sources-context",
	"personal-sources-scoring",
	"inspection-field-notes",
	"source-suggestions",
]
export const manualSuites = [
	"package-skills",
	"topic-matching",
	"inspection-findings",
	"review-pipeline",
	"topic-memories",
]
export const isolatedSuites = ["topic-memory-search", "personal-sources-context", "personal-sources-scoring"]
export const calibration = "grader-calibration"

export function suiteGate(name: string): number | null {
	if (name === "source-suggestions") {
		return null
	}
	return [
		calibration,
		"new-topic-chat",
		"topic-chat-tools",
		"text-moderation",
		"topic-matching",
		...isolatedSuites,
	].includes(name)
		? 1
		: 0.9
}

export function coverageIssues(
	files: string[],
	coverage: Record<string, Coverage>,
	scripts: Record<string, string>,
): string[] {
	// reject missing, conflicting or orphaned declarations before any model is initialized
	const issues: string[] = []
	const suites = new Set([...promptfooSuites, ...manualSuites])
	for (const name of new Set([...files, ...Object.keys(coverage)])) {
		const entry = coverage[name]
		if (!files.includes(name) || !entry) {
			issues.push(`${name}: missing prompt or coverage entry`)
		} else if (Array.isArray(entry)) {
			// every reference must lead to an executable suite
			if (!entry.length || new Set(entry).size !== entry.length) {
				issues.push(`${name}: list distinct suites`)
			}
			// check the executable behind every suite
			const unknown = entry.filter((name) => !suites.has(name) || !scripts[`eval:${name}`])
			issues.push(...unknown.map((suite) => `${name} unknown suite ${suite}`))
		} else if (!entry.reason.trim() || Object.keys(entry).length !== 1) {
			issues.push(`${name}: give one specific reason`)
		}
	}
	return issues
}

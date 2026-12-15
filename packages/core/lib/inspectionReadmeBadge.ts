import type { Visibility } from "@carlnotes/contracts/enums"
import { toInspectionReadmeBadgeLabel, toInspectionReadmeBadgePath } from "@carlnotes/contracts/inspectionReadmeBadges"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { SITE_URL } from "@carlnotes/contracts/site"
import { FIELD_CLASS } from "@carlnotes/nightshift/field"

// the outline and shadow around the badge on the inspection page, clipping the badge to its rounded corners
export const INSPECTION_README_BADGE_FRAME_CLASS = `overflow-hidden rounded-sm border shadow-raised ${FIELD_CLASS}`

export const INSPECTION_README_BADGE_FORMATS = ["Markdown", "HTML", "Image URL", "Prompt"] as const
export type InspectionReadmeBadgeFormat = (typeof INSPECTION_README_BADGE_FORMATS)[number]

/**
 * Builds the four README formats with public CarlNotes URLs.
 */
export function toInspectionReadmeBadgeFormats(
	topic: { id: string; name: string; visibility?: Visibility; inspectionKind?: string | null },
	readmeBadgeLabel: string,
): Record<InspectionReadmeBadgeFormat, string> {
	// reuse the Markdown verbatim in the prompt
	const badgeUrl = SITE_URL + toInspectionReadmeBadgePath(topic.id)
	// leave restricted links unchanged and attribute public badges by kind
	const inspectionKind =
		topic.visibility === "public" && topic.inspectionKind && toInspectionReadmeBadgeLabel(topic.inspectionKind)
			? topic.inspectionKind
			: null
	const topicUrl = `${SITE_URL + toTopicPath(topic)}?ref=inspection-badge${inspectionKind ? `&badgeKind=${inspectionKind}` : ""}`
	const badgeMarkdown = `[![${readmeBadgeLabel}](${badgeUrl})](${topicUrl})`
	return {
		Markdown: badgeMarkdown,
		HTML: `<a href="${topicUrl}"><img src="${badgeUrl}" alt="${readmeBadgeLabel}"></a>`,
		"Image URL": badgeUrl,
		Prompt: `Add the CarlNotes ${readmeBadgeLabel} badge to README.md.
Badge: ${badgeMarkdown}
Place it with the existing badges near the top of the README, matching their order and formatting. If there are none, put it on its own line directly under the title. Change nothing else.`,
	}
}

/**
 * Returns the README label for an eligible public inspection.
 */
export function toInspectionReadmeBadgeLabel(topic: {
	visibility: string
	inspectionKind?: string | null
}): string | null {
	if (topic.visibility !== "public") {
		return null
	}
	// map upgrades to its README label
	const inspectionKind = topic.inspectionKind
	if (inspectionKind === "upgrades") {
		return "tech stack"
	}
	return inspectionKind === "performance" || inspectionKind === "quality" ? inspectionKind : null
}

/**
 * Returns the stable image path for a Topic.
 */
export function toInspectionReadmeBadgePath(topicId: string): string {
	return `/badge/${encodeURIComponent(topicId)}.svg`
}

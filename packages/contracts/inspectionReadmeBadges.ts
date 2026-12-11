/** Returns the README label for an inspection kind regardless of Topic visibility. */
export function toInspectionReadmeBadgeLabel(inspectionKind?: string | null): string | null {
	if (inspectionKind === "upgrades") {
		return "tech stack"
	}
	return inspectionKind === "performance" || inspectionKind === "quality" || inspectionKind === "security"
		? inspectionKind
		: null
}

/**
 * Returns the stable image path for a Topic.
 */
export function toInspectionReadmeBadgePath(topicId: string): string {
	return `/badge/${encodeURIComponent(topicId)}.svg`
}

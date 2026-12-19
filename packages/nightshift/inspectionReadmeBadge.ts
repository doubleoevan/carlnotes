import {
	COFFEE_MUG_CUP_PATH,
	COFFEE_MUG_HANDLE_PATH,
	coffeeMugSteamWisps,
	coffeeMugStyle,
	toSteamWispPath,
} from "./coffeeMug"
import { colors } from "./colors"

export type InspectionScoreColors = { backgroundColor: string; color: string }

// apply the Shields coverage percentage bands
function toInspectionScoreBackgroundColor(score: number | null): string {
	if (score === null) {
		return "#939393"
	}
	if (score <= 0) {
		return "#dd4343"
	}

	// separate the yellow and yellow-green bands
	if (score < 80) {
		return "#d8b800"
	}
	if (score < 90) {
		return "#95991a"
	}

	if (score < 100) {
		return "#67ac09"
	}
	return "#4b0"
}

/**
 * Returns the background and text colors for an overall score.
 */
export function toInspectionScoreColors(score: number | null): InspectionScoreColors {
	return { backgroundColor: toInspectionScoreBackgroundColor(score), color: "#080808" }
}

// the static orange mug from the login page
const coffeeMugColor = colors.heroAccent.light
const coffeeMugSteamPaths = coffeeMugSteamWisps.map(({ x }) => `<path d="${toSteamWispPath(x)}"/>`).join("")
const coffeeMugSvg = `<g transform="translate(-.5 1) scale(.67)" stroke="${coffeeMugColor}" stroke-linecap="round" stroke-linejoin="round" fill="none" stroke-width="${coffeeMugStyle.cupStrokeWidth}">
<g stroke-width="${coffeeMugStyle.steamStrokeWidth}">${coffeeMugSteamPaths}</g>
<path d="${COFFEE_MUG_CUP_PATH}" fill="${coffeeMugColor}" fill-opacity="${coffeeMugStyle.cupFillOpacity}"/>
<path d="${COFFEE_MUG_HANDLE_PATH}"/></g>`

/**
 * Draws the score, the open issue count on an ungraded partial report, or pending.
 */
export function toInspectionReadmeBadgeSvg(
	readmeBadgeLabel: string,
	score: number | null,
	formatScore: (score: number) => string,
	partialOpenCount?: number,
): string {
	// reserve room for the mug and both decimal places of a fractional score
	const isPartial = partialOpenCount !== undefined
	const ungradedText = isPartial
		? `${partialOpenCount} ${partialOpenCount === 1 ? "issue" : "issues"} · partial`
		: "pending"
	const scoreText = score === null ? ungradedText : formatScore(score) + (isPartial ? " · partial" : "")
	// Measure both sections after formatting the partial marker.
	const badgeLabelWidth = Math.ceil(readmeBadgeLabel.length * 6.5) + 28
	const scoreSectionWidth = Math.ceil(scoreText.length * 7) + 12
	const badgeWidth = badgeLabelWidth + scoreSectionWidth
	const { backgroundColor, color } = toInspectionScoreColors(score)

	// round the outside corners with a single clip
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${badgeWidth}" height="20" viewBox="0 0 ${badgeWidth} 20" role="img" aria-label="${readmeBadgeLabel}: ${scoreText}">
<clipPath id="badge"><rect width="${badgeWidth}" height="20" rx="3"/></clipPath>
<g clip-path="url(#badge)"><rect width="${badgeLabelWidth}" height="20" fill="#404040"/><rect x="${badgeLabelWidth}" width="${scoreSectionWidth}" height="20" fill="${backgroundColor}"/></g>
${coffeeMugSvg}
<g text-anchor="middle" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11">
<text x="${(badgeLabelWidth + 18) / 2}" y="14" fill="#fff">${readmeBadgeLabel}</text><text x="${badgeLabelWidth + scoreSectionWidth / 2}" y="14" fill="${color}">${scoreText}</text>
</g></svg>`
}

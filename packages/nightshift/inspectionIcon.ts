// the Health Code Inspection icon, code brackets around a healthcare cross, in Lucide's stroke on a grid half again as
// wide as Lucide's 24 unit square, so each app draws it as a Lucide icon beside Lucide's own at the same height

/** The icon's name, in Lucide's kebab case. */
export const INSPECTION_ICON_NAME = "health-code"

/** The icon's grid in Lucide's units, 3 wide for every 2 tall. */
export const INSPECTION_ICON_GRID = { width: 36, height: 24 }

/**
 * The icon's strokes: the left bracket, the right bracket, and the cross between them, whose arms are drawn wider than
 * Lucide's stroke and end flat, as a healthcare cross's do.
 */
export const inspectionIconPaths = [
	{ d: "m9 4-7 8 7 8", key: "left-bracket" },
	{ d: "m27 20 7-8-7-8", key: "right-bracket" },
	{ d: "M18 5v14M11 12h14", key: "cross", strokeWidth: 4, strokeLinecap: "butt" as const },
]

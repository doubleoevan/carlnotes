// the Health Code Inspection icon as a Lucide icon on its own wide grid, which the Icon primitive draws like Lucide's own
import { INSPECTION_ICON_GRID, INSPECTION_ICON_NAME, inspectionIconPaths } from "@carlnotes/nightshift/inspectionIcon"
import { createLucideIcon } from "lucide-react-native"

/** The icon of Health Code Inspections wherever the feature shows one. */
export const InspectionIcon = createLucideIcon({
	name: INSPECTION_ICON_NAME,
	...INSPECTION_ICON_GRID,
	node: inspectionIconPaths.map((path) => ["path", path]),
})

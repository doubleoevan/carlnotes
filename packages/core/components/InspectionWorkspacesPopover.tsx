// the workspaces an Inspection read, as a count that opens their list: a popover on the web and a sheet in the app,
// shown as a link on the repository line, whose list links each workspace to GitHub, as a pill over a film or podcast
// episode card's image, and as plain text in the player card's corner. an Inspection of the whole repository shows
// nothing
import { ROOT_MODULE_PATH } from "@carlnotes/contracts/inspections"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { ComponentType, ReactNode } from "react"
import { toWorkspaceUrl } from "../lib/inspectionRepositoryLine"
import { toModuleLabel } from "../lib/newInspection"

/** The title over the list of the workspaces an Inspection read. */
const INSPECTED_WORKSPACES_TITLE = "Workspaces inspected"

// how the count shows: as a link on the repository line, as a pill over a card's image, or as plain muted text
export type InspectionWorkspacesVariant = "link" | "pill" | "text"

// each app's opener of the list with the count's label, and one workspace in the list, linked to GitHub if the line
// knows the repository
export type InspectionWorkspacesPopoverElements = {
	Popover: ComponentType<{
		label: string
		title: string
		variant: InspectionWorkspacesVariant
		children: ReactNode
	}>
	Workspace: ComponentType<{ label: string; isPath: boolean; href?: string }>
}

/**
 * Draws the count of the workspaces an Inspection read, as "3 workspaces", which opens their list. The root files show
 * by name, and every other workspace as its path, each linked to its folder on GitHub if the repository's files' url is
 * given.
 */
export function InspectionWorkspacesPopover({
	modulePaths,
	variant,
	treeUrl,
	elements: { Popover, Workspace },
}: {
	modulePaths: string[] | null | undefined
	variant: InspectionWorkspacesVariant
	treeUrl?: string
	elements: InspectionWorkspacesPopoverElements
}) {
	if (!modulePaths?.length) {
		return null
	}
	return (
		<Popover label={toCountLabel(modulePaths.length, "workspace")} title={INSPECTED_WORKSPACES_TITLE} variant={variant}>
			{modulePaths.map((modulePath) => (
				<Workspace
					key={modulePath}
					label={toModuleLabel(modulePath)}
					isPath={modulePath !== ROOT_MODULE_PATH}
					href={treeUrl && toWorkspaceUrl(treeUrl, modulePath)}
				/>
			))}
		</Popover>
	)
}

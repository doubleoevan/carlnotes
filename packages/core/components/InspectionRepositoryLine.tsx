import type { InspectionRepositoryLineData } from "@carlnotes/contracts/inspectionRepositories"
import { toHostWithoutWww } from "@carlnotes/contracts/seo"
import type { ComponentType, ReactNode } from "react"
import { toInspectionReadLabel, toRepositoryLineParts } from "../lib/inspectionRepositoryLine"

// each app's row that wraps its parts from the left one at a time, one part that keeps its words on one line, the
// repository host's icon, muted text, link with the commit's subject as its tooltip on the web, and the count of the
// picked workspaces that opens their list linked to their folders at the commit
export type InspectionRepositoryLineElements = {
	Inline: ComponentType<{ children: ReactNode }>
	Part: ComponentType<{ children: ReactNode }>
	HostIcon: ComponentType<{ host: string }>
	Text: ComponentType<{ text: string; tone: "muted" }>
	Link: ComponentType<{
		label: string
		href: string
		isCode?: boolean
		showLaunchIcon?: boolean
		tooltip?: string | null
	}>
	Workspaces: ComponentType<{ modulePaths: string[]; treeUrl: string }>
}

/**
 * An inspection Topic's repository line, which its header and its info popup show over the byline and reactions:
 * GitHub's icon and the repository linked to GitHub, then how many workspaces an Inspection of a picked few reads, which
 * opens their list, then the commit of its last Inspection linked to that commit, with its subject as a tooltip on the
 * web. On a narrow screen the three parts wrap from the left one at a time.
 */
export function InspectionRepositoryLine({
	inspectionRepository,
	elements: { Inline, Part, HostIcon, Text, Link, Workspaces },
}: {
	inspectionRepository: InspectionRepositoryLineData
	elements: InspectionRepositoryLineElements
}) {
	// the line's parts, and the picked workspaces, none for the whole repository
	const { repositoryName, repositoryUrl, treeUrl, commit } = toRepositoryLineParts(inspectionRepository)
	const modulePaths = inspectionRepository.modulePaths ?? []
	return (
		<Inline>
			{/* the repository, with the dot before the workspaces kept at its end */}
			<Part>
				<HostIcon host={toHostWithoutWww(repositoryUrl)} />
				<Link label={repositoryName} href={repositoryUrl} showLaunchIcon />
				{modulePaths.length > 0 && <Text tone="muted" text="·" />}
			</Part>
			{modulePaths.length > 0 && (
				<Part>
					<Workspaces modulePaths={modulePaths} treeUrl={treeUrl} />
				</Part>
			)}
			{commit && (
				<Part>
					<Text tone="muted" text="at" />
					<Link label={commit.label} href={commit.url} isCode tooltip={commit.subject} />
				</Part>
			)}
			{(inspectionRepository.readMode === "incremental" ||
				inspectionRepository.readReasons?.includes("incomplete")) && (
				<Text tone="muted" text={toInspectionReadLabel(inspectionRepository)} />
			)}
			{inspectionRepository.isProviderPaused && (
				<Text tone="muted" text="Paused. Check your model connection in Account." />
			)}
		</Inline>
	)
}

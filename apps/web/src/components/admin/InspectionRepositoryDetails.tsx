import { fetchAdminInspectionContext } from "@carlnotes/client/billingClient"
import type { AdminInspectionContext } from "@carlnotes/contracts/admin"
import { toRepositoryLineParts, toWorkspaceUrl } from "@carlnotes/core/lib/inspectionRepositoryLine"
import { toModuleLabel } from "@carlnotes/core/lib/newInspection"
import { Fragment, useEffect, useState } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"

/**
 * Shows the repository links and commit pinned to the selected Inspection.
 */
export function InspectionRepositoryDetails({ inspectionId }: { inspectionId: string }) {
	// read protected text only while this Inspection is open
	const [inspectionRepositoryContext, setInspectionRepositoryContext] = useState<AdminInspectionContext | null>()
	useEffect(() => {
		let isRepositoryRequestCurrent = true
		fetchAdminInspectionContext(inspectionId)
			.then((loadedRepositoryContext) => {
				if (isRepositoryRequestCurrent) {
					setInspectionRepositoryContext(loadedRepositoryContext)
				}
			})
			.catch(() => {
				if (isRepositoryRequestCurrent) {
					setInspectionRepositoryContext(null)
				}
			})
		return () => {
			isRepositoryRequestCurrent = false
		}
	}, [inspectionId])

	// distinguish a pending read from unavailable repository details
	if (inspectionRepositoryContext === undefined) {
		return <span role="status">Loading repository details…</span>
	}
	if (!inspectionRepositoryContext) {
		return <span>Repository details are unavailable.</span>
	}
	const { modulePaths } = inspectionRepositoryContext
	const {
		repositoryUrl,
		repositoryName,
		treeUrl: repositoryTreeUrl,
		commit: pinnedCommit,
	} = toRepositoryLineParts(inspectionRepositoryContext)
	return (
		<dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 [&_a]:text-link [&_a]:underline-offset-2 [&_a:hover]:underline [&_a:focus-visible]:underline [&_dt]:font-semibold">
			{/* repository */}
			<dt>Repository:</dt>
			<dd>
				<AnchorLink href={repositoryUrl}>{repositoryName}</AnchorLink>
			</dd>
			{/* pinned modules */}
			<dt>Modules:</dt>
			<dd>
				{!pinnedCommit ? (
					"Unavailable"
				) : modulePaths?.length ? (
					modulePaths.map((modulePath, moduleIndex) => (
						<Fragment key={modulePath}>
							{moduleIndex > 0 && ", "}
							<AnchorLink href={toWorkspaceUrl(repositoryTreeUrl, modulePath)}>{toModuleLabel(modulePath)}</AnchorLink>
						</Fragment>
					))
				) : (
					<AnchorLink href={repositoryTreeUrl}>Whole repository</AnchorLink>
				)}
			</dd>
			{/* pinned commit */}
			<dt>Commit:</dt>
			<dd>
				{pinnedCommit ? (
					<>
						<AnchorLink href={pinnedCommit.url}>
							<code>{pinnedCommit.label}</code>
						</AnchorLink>{" "}
						{pinnedCommit.subject || "No commit message recorded."}
					</>
				) : (
					"No commit was pinned."
				)}
			</dd>
		</dl>
	)
}

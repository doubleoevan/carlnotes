import { fetchAdminInspectionContext } from "@carlnotes/client/billingClient"
import type { AdminInspectionContext } from "@carlnotes/contracts/admin"
import { toRepositoryLineParts, toWorkspaceUrl } from "@carlnotes/core/lib/inspectionTopicPage"
import { toModuleLabel } from "@carlnotes/core/lib/newInspection"
import { Fragment, useEffect, useState } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"

/** Share the same pinned repository details between the tooltip and the expanded row. */
export function InspectionRepositoryDetails({ inspectionId }: { inspectionId: string }) {
	// Only fetch while the tooltip or touch detail is mounted. Do not cache protected text across rows.
	const [context, setContext] = useState<AdminInspectionContext | null>()
	useEffect(() => {
		let current = true
		fetchAdminInspectionContext(inspectionId)
			.then((details) => {
				if (current) {
					setContext(details)
				}
			})
			.catch(() => {
				if (current) {
					setContext(null)
				}
			})
		return () => {
			current = false
		}
	}, [inspectionId])

	// An unpinned inspection has no confirmed selection. A pinned null selection means the whole repository.
	if (context === undefined) {
		return <span role="status">Loading repository details…</span>
	}
	if (!context) {
		return <span>Repository details are unavailable.</span>
	}
	const { modulePaths } = context
	const { repositoryUrl, repositoryName, treeUrl, commit } = toRepositoryLineParts(context)
	return (
		<div className="max-h-[40dvh] space-y-1 overflow-y-auto wrap-anywhere [&_a]:underline-offset-2 [&_a:hover]:underline [&_a:focus-visible]:underline">
			<p className="font-semibold">
				<AnchorLink href={repositoryUrl}>{repositoryName}</AnchorLink>
			</p>
			{commit ? (
				<>
					<p>
						<strong>Modules</strong>{" "}
						{modulePaths?.length ? (
							modulePaths.map((path, index) => (
								<Fragment key={path}>
									{index > 0 && ", "}
									<AnchorLink href={toWorkspaceUrl(treeUrl, path)}>{toModuleLabel(path)}</AnchorLink>
								</Fragment>
							))
						) : (
							<AnchorLink href={treeUrl}>Whole repository</AnchorLink>
						)}
					</p>
					<p>
						<strong>Commit</strong>{" "}
						<AnchorLink href={commit.url}>
							<code>{commit.label}</code>
						</AnchorLink>{" "}
						{commit.subject || "No commit message recorded."}
					</p>
				</>
			) : (
				<p>No commit was pinned.</p>
			)}
		</div>
	)
}

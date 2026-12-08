import { fetchAdminInspectionCalls } from "@carlnotes/client/billingClient"
import type { AdminInspectionWeekRow } from "@carlnotes/contracts/admin"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { toCountLabel } from "@carlnotes/contracts/text"
import { useEffect, useState } from "react"
import { Button } from "@/components/primitives/button"
import { HIGHLIGHT_SCROLLBAR_CLASS } from "@/lib/styleClasses"

import { InspectionRepositoryDetails } from "./InspectionRepositoryDetails"

type Props = { week: AdminInspectionWeekRow; inspectionId: string }

// Older calls without a verified model keep their recorded alias.
function toInspectionModelLabel({ modelId, modelSource, alias }: InspectionModelAttempt): string {
	if (!modelId) {
		return alias
	}
	const name = modelId.replace(
		/^claude-([a-z]+)-(\d+)-(\d+)(?=-|$)/i,
		(_, family: string, major: string, minor: string) =>
			`Claude ${family.charAt(0).toUpperCase()}${family.slice(1)} ${major}.${minor}`,
	)
	return modelSource === "configured" ? `${name} (configured)` : name
}

/** Show each paid request and its tool sizes without exposing repository text. */
export function InspectionCallDetails({ week, inspectionId }: Props) {
	// Load only the expanded inspection and ignore late responses after paging or closing.
	const [offset, setOffset] = useState(0)
	const [page, setPage] = useState<Awaited<ReturnType<typeof fetchAdminInspectionCalls>> | null>(null)
	const [failed, setFailed] = useState(false)
	useEffect(() => {
		let current = true
		setPage(null)
		setFailed(false)
		fetchAdminInspectionCalls(week, inspectionId, offset)
			.then((result) => {
				if (current) {
					setPage(result)
				}
			})
			.catch(() => {
				if (current) {
					setFailed(true)
				}
			})
		return () => {
			current = false
		}
	}, [week, inspectionId, offset])

	// Limit the call list's height without moving the inspection rows out of reach.
	return (
		<section aria-label="Model calls" className="sticky left-4 w-[100cqw] space-y-2 py-2">
			<InspectionRepositoryDetails inspectionId={inspectionId} />
			<h4 className="font-medium">Model calls</h4>
			<div key={offset} className={`max-h-[50dvh] overflow-y-auto wrap-anywhere text-sm ${HIGHLIGHT_SCROLLBAR_CLASS}`}>
				{!page && <p role="status">{failed ? "Couldn’t load model calls." : "Loading model calls…"}</p>}
				{page?.calls.length === 0 && <p>No model calls were recorded for this inspection.</p>}
				{page?.calls.map((call) => (
					<details key={call.id} className="border-b py-2 text-sm">
						<summary className="cursor-pointer">
							{call.role} {call.step} · {call.payer} · {call.status} ·{" "}
							{call.costDollars === null ? "Cost pending" : `$${call.costDollars.toFixed(7)}`}
						</summary>
						<p>
							<span title={call.modelId ? `${call.modelId} · ${call.alias}` : undefined}>
								{toInspectionModelLabel(call)}
							</span>{" "}
							· {call.effort} · Attempt {call.attempt} · {call.durationMs ?? "—"} ms
						</p>
						<p>
							Input {call.tokens?.input ?? "—"} · Output {call.tokens?.output ?? "—"} · Cache reads{" "}
							{call.tokens?.cacheRead ?? "—"} · Writes {call.tokens?.cacheWrite ?? "—"}
						</p>
						<p>
							Requested {call.requestedLifetime ?? "—"} · Observed {call.effectiveLifetime ?? "—"} · 5 min{" "}
							{call.tokens?.fiveMinuteWrites ?? "—"} · 1 hour {call.tokens?.hourWrites ?? "—"}
						</p>
						<p>
							{toCountLabel(call.tools.length, "tool call")}
							{call.tools.length > 0 && " · "}
							{call.tools.map((tool) => `${tool.name} (${tool.resultBytes} bytes)`).join(", ")}
						</p>
					</details>
				))}
			</div>
			{(offset > 0 || page?.hasMore) && (
				<div className="flex gap-2">
					{offset > 0 && (
						<Button size="sm" onClick={() => setOffset(offset - 50)}>
							Previous
						</Button>
					)}
					{page?.hasMore && (
						<Button size="sm" onClick={() => setOffset(offset + 50)}>
							Next
						</Button>
					)}
				</div>
			)}
		</section>
	)
}

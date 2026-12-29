import { fetchAdminInspectionCalls } from "@carlnotes/client/billingClient"
import type { AdminInspectionWeekRow } from "@carlnotes/contracts/admin"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { capitalize } from "@carlnotes/contracts/scheduleLabels"
import { ChevronRight } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/primitives/button"
import { useScrollRegionTabStop } from "@/hooks/useScrollRegionTabStop"
import { HIGHLIGHT_SCROLLBAR_CLASS, SCROLL_REGION_FOCUS_CLASS } from "@/lib/styleClasses"
import { InspectionRepositoryDetails } from "./InspectionRepositoryDetails"

type InspectionCallDetailsProps = { week: AdminInspectionWeekRow; inspectionId: string }

// use readable names for steps that span more than one word
const inspectionCallRoleLabels: Record<InspectionModelAttempt["role"], string> = {
	architecture: "Architecture",
	finder: "Finder",
	fileRead: "File read",
	analysis: "Analysis",
	recheck: "Recheck",
	fieldNotes: "Field notes",
	findingTitles: "Finding titles",
	findingRanks: "Finding ranks",
	outline: "Outline",
	chapter: "Chapter",
	guidance: "Guidance",
}

// keep sub-cent costs precise and omit trailing zeros after the cents
const inspectionCallCostFormatter = new Intl.NumberFormat("en-US", {
	style: "currency",
	currency: "USD",
	maximumFractionDigits: 7,
})
const cacheLifetimeLabels = { "5m": "5 min", "1h": "1 hour", mixed: "Mixed" }

// align the value columns across the attempt, usage and tool sections
const callDetailGridClass =
	"col-span-full grid grid-cols-subgrid gap-y-1.5 [&_dt]:text-muted-foreground [&_dd]:font-medium"

// keep the recorded alias when an older call has no verified model
function toInspectionModelLabel({ modelId, modelSource, alias }: InspectionModelAttempt): string {
	if (!modelId) {
		return alias
	}
	const inspectionModelName = modelId.replace(
		/^claude-([a-z]+)-(\d+)-(\d+)(?=-|$)/i,
		(_, modelFamily: string, majorVersion: string, minorVersion: string) =>
			`Claude ${modelFamily.charAt(0).toUpperCase()}${modelFamily.slice(1)} ${majorVersion}.${minorVersion}`,
	)
	return modelSource === "configured" ? `${inspectionModelName} (configured)` : inspectionModelName
}

/**
 * Shows the pinned repository and one page of model calls for an Inspection.
 */
export function InspectionCallDetails({ week: inspectionWeek, inspectionId }: InspectionCallDetailsProps) {
	// keep one keyboard scroll region for the repository and all calls
	const inspectionDetailsRegion = useScrollRegionTabStop<HTMLElement>()

	// ignore late responses after paging or closing
	const [modelCallOffset, setModelCallOffset] = useState(0)
	const [modelCallPage, setModelCallPage] = useState<Awaited<ReturnType<typeof fetchAdminInspectionCalls>> | null>(null)
	const [hasModelCallLoadFailed, setModelCallLoadFailed] = useState(false)
	useEffect(() => {
		let isModelCallRequestCurrent = true
		setModelCallPage(null)
		setModelCallLoadFailed(false)
		fetchAdminInspectionCalls(inspectionWeek, inspectionId, modelCallOffset)
			.then((loadedModelCallPage) => {
				if (isModelCallRequestCurrent) {
					setModelCallPage(loadedModelCallPage)
				}
			})
			.catch(() => {
				if (isModelCallRequestCurrent) {
					setModelCallLoadFailed(true)
				}
			})
		return () => {
			isModelCallRequestCurrent = false
		}
	}, [inspectionWeek, inspectionId, modelCallOffset])

	// keep the modal header fixed while long lists scroll
	return (
		<section
			{...inspectionDetailsRegion}
			aria-label="Inspection details"
			className={`min-h-0 overflow-y-auto wrap-anywhere text-sm ${HIGHLIGHT_SCROLLBAR_CLASS} ${SCROLL_REGION_FOCUS_CLASS}`}
		>
			<div className="space-y-4">
				{/* repository and pinned commit */}
				<InspectionRepositoryDetails inspectionId={inspectionId} />
				{/* model calls */}
				<div key={modelCallOffset} className="space-y-2 border-t pt-4">
					<h3 className="font-semibold">Model Calls:</h3>
					{!modelCallPage && (
						<p role="status">{hasModelCallLoadFailed ? "Couldn’t load model calls." : "Loading model calls…"}</p>
					)}
					{modelCallPage?.calls.length === 0 && <p className="text-muted-foreground">None recorded</p>}
					{modelCallPage && modelCallPage.calls.length > 0 && (
						<ol className="@container" aria-label="Model calls" start={modelCallOffset + 1}>
							{modelCallPage.calls.map((inspectionModelCall) => (
								<li key={inspectionModelCall.id} className="border-b last:border-0 has-[details[open]]:border-0">
									<InspectionModelCallRow call={inspectionModelCall} />
								</li>
							))}
						</ol>
					)}
				</div>
				{/* call pages */}
				{(modelCallOffset > 0 || modelCallPage?.hasMore) && (
					<div className="flex gap-2">
						{modelCallOffset > 0 && (
							<Button size="sm" onClick={() => setModelCallOffset(modelCallOffset - 50)}>
								Previous
							</Button>
						)}
						{modelCallPage?.hasMore && (
							<Button size="sm" onClick={() => setModelCallOffset(modelCallOffset + 50)}>
								Next
							</Button>
						)}
					</div>
				)}
			</div>
		</section>
	)
}

// keep the call, outcome and charge aligned when scanning attempts
function InspectionModelCallRow({ call: inspectionModelCall }: { call: InspectionModelAttempt }) {
	const { costDollars: callCostDollars, status: callStatus } = inspectionModelCall
	return (
		<details className="group/call">
			{/* call summary */}
			<summary className="grid min-h-11 cursor-pointer list-none grid-cols-[minmax(0,1fr)_4.25rem_4.875rem] @max-[18rem]:grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1 rounded-md px-2 py-2 text-xs hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-link group-open/call:bg-primary/15 sm:grid-cols-[minmax(0,1fr)_7rem_7rem] sm:px-3 sm:text-sm [&::-webkit-details-marker]:hidden">
				<span className="flex items-center gap-1 font-semibold text-link text-sm sm:gap-1.5">
					<ChevronRight aria-hidden="true" className="size-4 shrink-0 transition-transform group-open/call:rotate-90" />
					<span>
						{inspectionCallRoleLabels[inspectionModelCall.role]}
						{inspectionModelCall.step !== null && ` ${inspectionModelCall.step}`}
					</span>
				</span>
				<span
					className={`@max-[18rem]:col-start-1 @max-[18rem]:pl-5 ${callStatus === "failed" ? "font-semibold text-destructive" : "text-muted-foreground"}`}
				>
					{capitalize(callStatus)}
				</span>
				<span className="text-right tabular-nums @max-[18rem]:col-start-2 @max-[18rem]:row-span-2 @max-[18rem]:row-start-1">
					{callCostDollars === null ? "Cost pending" : inspectionCallCostFormatter.format(callCostDollars)}
				</span>
			</summary>
			{/* attempt details */}
			<div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 px-2 py-3 tabular-nums sm:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] sm:px-3">
				<dl className={callDetailGridClass}>
					<dt>Model</dt>
					<dd
						className="sm:col-span-3"
						title={
							inspectionModelCall.modelId ? `${inspectionModelCall.modelId} · ${inspectionModelCall.alias}` : undefined
						}
					>
						{toInspectionModelLabel(inspectionModelCall)}
					</dd>
					<dt>Attempt</dt>
					<dd>{inspectionModelCall.attempt}</dd>
					<dt>Duration</dt>
					<dd>
						{inspectionModelCall.durationMs === null
							? "—"
							: `${inspectionModelCall.durationMs.toLocaleString("en-US")} ms`}
					</dd>
					<dt>Paid by</dt>
					<dd>{capitalize(inspectionModelCall.payer)}</dd>
					<dt>Effort</dt>
					<dd>{inspectionModelCall.effort === "xhigh" ? "Extra high" : capitalize(inspectionModelCall.effort)}</dd>
				</dl>
				{/* token counts and cache lifetimes */}
				<InspectionModelCallUsage call={inspectionModelCall} />
				{/* tools and result sizes */}
				<dl className={`${callDetailGridClass} border-t pt-3`}>
					<dt>Tool calls{inspectionModelCall.tools.length > 0 && ` (${inspectionModelCall.tools.length})`}</dt>
					<dd className="grid grid-cols-[fit-content(50%)_minmax(0,1fr)] gap-x-2 gap-y-1.5 @max-[18rem]:grid-cols-1 sm:col-span-3">
						{inspectionModelCall.tools.length === 0 && "None"}
						{Array.from(inspectionModelCall.tools.entries(), ([toolCallIndex, toolCall]) => (
							<div key={toolCallIndex} className="col-span-full grid grid-cols-subgrid items-baseline">
								<span className="font-semibold">{toolCall.name}</span>
								<span className="font-normal text-xs sm:text-sm">
									({toolCall.resultBytes.toLocaleString("en-US")} bytes)
								</span>
							</div>
						))}
					</dd>
				</dl>
			</div>
		</details>
	)
}

// distinguish missing usage from a measured zero
function InspectionModelCallUsage({ call: inspectionModelCall }: { call: InspectionModelAttempt }) {
	const {
		tokens: callTokenCounts,
		requestedLifetime: requestedCacheLifetime,
		effectiveLifetime: effectiveCacheLifetime,
	} = inspectionModelCall
	return (
		<dl className={`${callDetailGridClass} border-t pt-3`}>
			{/* token usage */}
			<dt>Input tokens</dt>
			<dd>{callTokenCounts?.input?.toLocaleString("en-US") ?? "—"}</dd>
			<dt>Output tokens</dt>
			<dd>{callTokenCounts?.output?.toLocaleString("en-US") ?? "—"}</dd>
			<dt>Cache reads</dt>
			<dd>{callTokenCounts?.cacheRead?.toLocaleString("en-US") ?? "—"}</dd>
			<dt>Cache writes</dt>
			<dd>{callTokenCounts?.cacheWrite?.toLocaleString("en-US") ?? "—"}</dd>
			{/* cache lifetimes */}
			<dt>Requested cache</dt>
			<dd>{requestedCacheLifetime ? cacheLifetimeLabels[requestedCacheLifetime] : "—"}</dd>
			<dt>Observed cache</dt>
			<dd>{effectiveCacheLifetime ? cacheLifetimeLabels[effectiveCacheLifetime] : "—"}</dd>
			<dt>5 min writes</dt>
			<dd>{callTokenCounts?.fiveMinuteWrites?.toLocaleString("en-US") ?? "—"}</dd>
			<dt>1 hour writes</dt>
			<dd>{callTokenCounts?.hourWrites?.toLocaleString("en-US") ?? "—"}</dd>
		</dl>
	)
}

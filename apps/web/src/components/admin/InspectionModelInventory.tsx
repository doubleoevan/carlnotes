import { sendPlatformInspectionInventory } from "@carlnotes/client/billingClient"
import type { PlatformInspectionInventory, PlatformInspectionRequest } from "@carlnotes/contracts/inspectionProviders"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/primitives/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/primitives/select"
import { TableCard } from "@/components/table/TableCard"
import { TABLE_CLASS, TABLE_HEAD_CLASS, TABLE_SCROLL_CLASS } from "@/lib/tableClasses"

const PROVIDERS = { anthropic: "Anthropic", openai: "OpenAI", bedrock: "Amazon Bedrock", vertex: "Google Vertex AI" }
const STATUS = { passed: "Passed", missing: "No longer listed", unverified: "Not tested yet", failed: "Failed" }

// Only check provider access when an administrator opens the inventory.
export function InspectionModelInventory() {
	const [inventory, setInventory] = useState<PlatformInspectionInventory>()
	const [provider, setProvider] = useState("anthropic")
	const [busy, setBusy] = useState(true)
	const current = inventory?.find((item) => item.provider === provider)

	// The accordion mounts this card on demand. Ignore responses from an earlier opening.
	useEffect(() => {
		let active = true
		sendPlatformInspectionInventory({ action: "list" }).then(
			(models) => {
				if (active) {
					setInventory(models)
					setBusy(false)
				}
			},
			() => {
				if (active) {
					setBusy(false)
				}
			},
		)
		return () => {
			active = false
		}
	}, [])

	// Only the explicit actions below can refresh provider access or change a recommendation.
	async function update(request: PlatformInspectionRequest): Promise<void> {
		setBusy(true)
		try {
			setInventory(await sendPlatformInspectionInventory(request))
		} catch {
			toast.error("Couldn’t verify the list of inspection models. Try again.")
		} finally {
			setBusy(false)
		}
	}
	return (
		<TableCard>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">
					The recommended model is the default for owners who connect their own key. Each provider needs a passing
					evaluation.
				</p>
				<Button size="sm" disabled={busy} onClick={() => void update({ action: inventory ? "refresh" : "list" })}>
					{busy ? "Checking access…" : inventory ? "Refresh" : "Try again"}
				</Button>
			</div>
			{!busy && !inventory && (
				<p className="mt-2 text-sm" role="alert">
					Couldn’t load inspection models.
				</p>
			)}
			{inventory && current && (
				<div className="mt-3 space-y-3">
					<Select value={provider} onValueChange={setProvider}>
						<SelectTrigger aria-label="Model provider" className="w-full sm:w-64">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{inventory.map((row) => (
								<SelectItem key={row.provider} value={row.provider}>
									{PROVIDERS[row.provider]}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
					{current.state !== "current" && (
						<p role="status">
							{current.state === "stale"
								? "Couldn’t verify model access. Refresh to try again."
								: "Platform access is not configured for this provider."}
						</p>
					)}
					{current.models.length > 0 && (
						<div className={TABLE_SCROLL_CLASS}>
							<table className={TABLE_CLASS} aria-label="Inspection Models">
								<thead className={TABLE_HEAD_CLASS}>
									<tr>
										<th>Model</th>
										<th>Reasoning effort</th>
										<th>Evaluation</th>
										<th>Default</th>
									</tr>
								</thead>
								<tbody>
									{current.models.map((model) => {
										const executionId = model.executionId
										return (
											<tr key={executionId ?? model.id}>
												<td className="py-2 pr-4 wrap-anywhere">
													{model.id}
													<div className="text-xs text-muted-foreground">{model.context}</div>
												</td>
												<td className="pr-4">{model.efforts?.join(", ") || "Unverified"}</td>
												<td className="pr-4">
													{STATUS[model.status]}
													<div className="text-xs text-muted-foreground">{model.version}</div>
													<div className="text-xs">{model.roles.join(", ")}</div>
												</td>
												<td>
													{model.recommended
														? "Recommended"
														: executionId &&
															model.status === "passed" && (
																<Button
																	size="sm"
																	disabled={busy}
																	aria-label={`Recommend ${model.id}`}
																	onClick={() => void update({ action: "recommend", executionId })}
																>
																	Recommend
																</Button>
															)}
												</td>
											</tr>
										)
									})}
								</tbody>
							</table>
						</div>
					)}
				</div>
			)}
		</TableCard>
	)
}

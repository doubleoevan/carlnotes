import type { InspectionPreviewResponse } from "@carlnotes/contracts/inspections"
import { withInspectionPreviewResult, withRepositoryUrl } from "./newInspection"

export const MODULES = [
	{ path: "apps/api", inspectableBytes: 12_400_000 },
	{ path: "packages/db", inspectableBytes: 5_600_000 },
]
export const PREVIEW: InspectionPreviewResponse = {
	defaultInspectionModel: "anthropicStandard",
	githubOwner: "acme",
	githubName: "shop",
	topicName: "Shop Performance inspection",
	modules: MODULES,
	inspectableBytes: 18_000_000,
	estimateCents: 2430,
}
export const PREVIEWED_STATE = withInspectionPreviewResult(withRepositoryUrl(" https://github.com/acme/shop "), PREVIEW)

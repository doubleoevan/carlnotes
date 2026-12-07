// the web's upsell for a user whose plan has no inspections, a visitor among them
import { PLANS_PATH } from "@carlnotes/contracts/plans"
import { NEW_INSPECTION_COPY } from "@carlnotes/core/lib/newInspection"
import type { UseNavigateResult } from "@tanstack/react-router"
import { toast } from "sonner"

/**
 * Shows the toast that inspections come with the Enterprise plan and opens the plans page.
 */
export function openInspectionUpsell(navigate: UseNavigateResult<string>): void {
	toast(NEW_INSPECTION_COPY.enterpriseLine)
	void navigate({ to: PLANS_PATH })
}

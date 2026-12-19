import { inspectionKinds, isInspectionEnabled } from "@carlnotes/contracts/enums"
import { INSPECTION_KIND_NAMES } from "@carlnotes/contracts/inspectionKinds"
import { INSPECTION_SIZE_LIMIT_BYTES, toMegabyteText } from "@carlnotes/contracts/inspections"
import { z } from "zod"
import { callCreateInspection } from "./createInspectionResults"
import { CONNECT_ACCOUNT_TEXT } from "./results"
import { type RegisterToolsOptions, toTextResult } from "./toolShapes"

// create_inspection, which takes no topic and acts alike on the bound route
export function registerCreateInspectionTool({ mcpServer, toolCaller }: RegisterToolsOptions): void {
	// the overview and the inspection_kind input list the enabled inspection kinds
	const enabledInspectionKinds = inspectionKinds.filter((inspectionKind) => isInspectionEnabled(inspectionKind))
	const inspectionKindNames = enabledInspectionKinds.map((inspectionKind) => INSPECTION_KIND_NAMES[inspectionKind])
	const inspectionKindsText = new Intl.ListFormat("en-GB", { type: "disjunction" }).format(inspectionKindNames)
	const createInspectionToolDescription = `Preview a public GitHub repository for a Health Code Inspection. Enterprise users and admins can create an invite-only inspection topic for ${inspectionKindsText} after confirmation.`
	mcpServer.registerTool(
		"create_inspection",
		{
			title: "Create an inspection",
			description: `${createInspectionToolDescription} The first call creates and spends nothing. It returns the repository’s workspaces with their sizes, what is picked against the ${toMegabyteText(INSPECTION_SIZE_LIMIT_BYTES)} inspection size limit, an estimate in cents, and a confirmation. Show the estimate, who pays and any amount over the remaining Budget and wait for them to confirm, then repeat the same fields with that confirmation, which starts the inspection. module_paths is optional. Carl reads what fits, prioritizes production code and lists skipped files in the report. Use it when the user asks Carl or CarlNotes to inspect a repository, with phrases like inspect my repo or check my repo's performance.`,
			inputSchema: {
				repository_url: z.string().max(2000).describe("The repository's url, as https://github.com/owner/name."),
				inspection_kind: z.enum(enabledInspectionKinds).describe("What to inspect the repository for."),
				module_paths: z
					.array(z.string().max(500))
					.max(200)
					.optional()
					.describe(
						"The repository's module paths to inspect, from the preview. Leave out to read what fits across the repository.",
					),
				confirmation: z
					.string()
					.max(200)
					.optional()
					.describe("The confirmation of the preview the user agreed to. Leave out to preview."),
			},
			annotations: {
				title: "Create an inspection",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: true,
			},
		},
		async ({ repository_url, inspection_kind, module_paths, confirmation }) => {
			if (toolCaller.kind !== "user") {
				return toTextResult(CONNECT_ACCOUNT_TEXT)
			}
			return callCreateInspection({
				userId: toolCaller.userId,
				plan: toolCaller.plan,
				clientId: toolCaller.clientId,
				repositoryUrl: repository_url.trim(),
				inspectionKind: inspection_kind,
				modulePaths: module_paths,
				confirmation,
			})
		},
	)
}

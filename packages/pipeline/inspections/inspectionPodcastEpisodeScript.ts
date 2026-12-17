// the model calls that write an inspection podcast episode's script drafts: the outline, which titles the podcast
// episode and its planned chapters, and one segment call for each chapter, which writes the chapter's turns in its
// parts. a call returns its draft unchecked, with its cost
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingImpact, InspectionFindingStatus } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionFindingType } from "@carlnotes/contracts/inspections"
import { podcastEpisodeTurnPayload } from "@carlnotes/contracts/payloads"
import { aliasModelCost } from "@carlnotes/models/budget"
import {
	inspectionCallPrices,
	inspectionScriptCharge,
	withInspectionScriptDraft,
} from "@carlnotes/models/inspectionModelCalls"
import { toServedAlias } from "@carlnotes/models/litellmProxy"
import { inspectionScriptModel } from "@carlnotes/models/models"
import { PRIVATE_MODEL_OPTIONS } from "@carlnotes/models/privateModelOptions"
import type { BuiltPrompt } from "@carlnotes/models/prompts/fetch"
import { generateText, NoObjectGeneratedError, Output } from "ai"
import { z } from "zod"
import { type ScriptCallResult, throwScriptDraftError } from "../podcast/generatePodcastEpisodeScript"
import { RejectedScriptError } from "../podcast/podcastEpisodeScript"
import { inspectionChapterMotions } from "../topicVideo/inspectionVisuals"
import { buildInspectionChapterPrompt, buildInspectionOutlinePrompt } from "./inspectionPodcastEpisodePrompts"
import type { InspectionPodcastEpisodePlan } from "./planInspectionPodcastEpisode"
import type { InspectionArchitecture } from "./readInspectionArchitecture"

// one Inspection Finding as the script prompts read it, and whether this Inspection found it first
export type ScriptInspectionFinding = {
	inspectionFindingId: string
	findingType: InspectionFindingType
	filePath: string
	symbolName: string
	// what goes wrong, the fix, and the impact
	mechanism: string
	fix: string
	impact: InspectionFindingImpact
	// its status after the comparison, a reopened finding's note, and whether it is new
	status: InspectionFindingStatus
	note: string | null
	isNew: boolean
}

// what every script call reads: the kind, the repository as owner/name, the architecture read, the plan, the
// findings it names, the Topic's active field notes newest first, and the key to bill
export type InspectionScriptInput = {
	isPrivateRepository?: boolean
	inspectionUpdate?: { commitCount: number | null; areas: string[] }
	inspectionKind: InspectionKind
	repositoryName: string
	architecture: InspectionArchitecture
	plan: InspectionPodcastEpisodePlan
	inspectionFindings: ScriptInspectionFinding[]
	// the background the hosts may draw on, and the key to bill
	fieldNotes: string[]
	litellmApiKey?: string
}

// the outline the first call writes: the episode's title and description, and a title for each planned chapter
const inspectionPodcastEpisodeOutlinePayload = z.object({
	title: z.string().trim().min(1),
	description: z.string().trim().min(1),
	chapterTitles: z.array(z.string().trim().min(1)),
})
export type InspectionPodcastEpisodeOutline = z.infer<typeof inspectionPodcastEpisodeOutlinePayload>

// one turn of an inspection chapter, with the components it names. a finding chapter's turns belong to its planned
// finding, so a turn names no file and no symbol
const inspectionTurnPayload = podcastEpisodeTurnPayload.extend({ componentNames: z.array(z.string()) })
export type InspectionTurn = z.infer<typeof inspectionTurnPayload>

// what one segment call writes for its chapter: its parts' turns, a finding chapter's highlight, the first chapter's
// cold open, and the last chapter's sign-off and goodbye
const inspectionChapterDraftPayload = z.object({
	coldOpen: z.array(podcastEpisodeTurnPayload).optional(),
	parts: z.array(z.object({ turns: z.array(inspectionTurnPayload) })),
	highlight: z
		.object({
			componentNames: z.array(z.string()),
			edges: z.array(z.object({ from: z.string(), to: z.string() })),
			motion: z.enum(inspectionChapterMotions),
		})
		.optional(),
	signOff: z.array(podcastEpisodeTurnPayload).optional(),
	goodbye: z.array(podcastEpisodeTurnPayload).optional(),
})
export type InspectionChapterDraft = z.infer<typeof inspectionChapterDraftPayload>

/**
 * Returns the schema of an optional key as a script call sends it: a key the model must always send, null if it has
 * nothing to send, which the parse returns as undefined. OpenAI's strict structured outputs refuse an optional key.
 */
function toRequiredNullableSchema<Schema extends z.ZodType>(
	schema: Schema,
): z.ZodPipe<z.ZodNullable<Schema>, z.ZodTransform<z.output<Schema> | undefined, z.output<Schema> | null>> {
	return schema.nullable().transform((value) => value ?? undefined)
}

// a turn as a script call sends it, with its style always sent
const strictPodcastEpisodeTurnPayload = podcastEpisodeTurnPayload.extend({
	style: toRequiredNullableSchema(podcastEpisodeTurnPayload.shape.style.unwrap()),
})

// a chapter draft as a script call sends it, with every key and each turn's style always sent
const strictInspectionChapterDraftPayload = inspectionChapterDraftPayload.extend({
	coldOpen: toRequiredNullableSchema(z.array(strictPodcastEpisodeTurnPayload)),
	parts: z.array(
		z.object({ turns: z.array(strictPodcastEpisodeTurnPayload.extend({ componentNames: z.array(z.string()) })) }),
	),
	highlight: toRequiredNullableSchema(inspectionChapterDraftPayload.shape.highlight.unwrap()),
	signOff: toRequiredNullableSchema(z.array(strictPodcastEpisodeTurnPayload)),
	goodbye: toRequiredNullableSchema(z.array(strictPodcastEpisodeTurnPayload)),
})

// one outline call: the script input, and why the previous draft was rejected
export type GenerateInspectionOutlineOptions = InspectionScriptInput & {
	podcastEpisodeId?: string
	draftNumber?: number
	rejectionReason?: string
	onRejectedDraftCost?: (dollars: number) => Promise<void>
}

// one segment call: what an outline call takes, the outline, and the index of the chapter to write
export type GenerateInspectionChapterOptions = GenerateInspectionOutlineOptions & {
	outline: InspectionPodcastEpisodeOutline
	chapterIndex: number
}

/**
 * Writes one draft of an inspection podcast episode's outline and returns it with what the model call cost.
 */
export async function generateInspectionPodcastEpisodeOutline(
	generateInspectionOutlineOptions: GenerateInspectionOutlineOptions,
): Promise<ScriptCallResult<InspectionPodcastEpisodeOutline>> {
	// the prompt, then the call
	const outlinePrompt = await buildInspectionOutlinePrompt(generateInspectionOutlineOptions)
	return sendScriptCall({
		draftIdentity: generateInspectionOutlineOptions,
		litellmApiKey: generateInspectionOutlineOptions.litellmApiKey,
		onRejectedDraftCost: generateInspectionOutlineOptions.onRejectedDraftCost,
		schema: inspectionPodcastEpisodeOutlinePayload,
		builtPrompt: outlinePrompt,
	})
}

/**
 * Writes one draft of an inspection chapter's turns and returns it with what the model call cost.
 */
export async function generateInspectionChapterDraft(
	generateInspectionChapterOptions: GenerateInspectionChapterOptions,
): Promise<ScriptCallResult<InspectionChapterDraft>> {
	// the prompt, then the call
	const chapterPrompt = await buildInspectionChapterPrompt(generateInspectionChapterOptions)
	return sendScriptCall<InspectionChapterDraft>({
		draftIdentity: generateInspectionChapterOptions,
		litellmApiKey: generateInspectionChapterOptions.litellmApiKey,
		onRejectedDraftCost: generateInspectionChapterOptions.onRejectedDraftCost,
		schema: strictInspectionChapterDraftPayload,
		builtPrompt: chapterPrompt,
	})
}

// one script call at the effort that litellm-config.yaml sets for the script alias, with no effort of its own. both
// aliases' prices are read first so the call does not start if its spend could not be charged, and the draft is priced
// at the alias that served it, the fallback's if the proxy fell back
async function sendScriptCall<Draft>({
	draftIdentity,
	litellmApiKey,
	schema,
	builtPrompt,
	onRejectedDraftCost,
}: {
	draftIdentity: Pick<GenerateInspectionOutlineOptions, "podcastEpisodeId" | "draftNumber"> & { chapterIndex?: number }
	onRejectedDraftCost?: (dollars: number) => Promise<void>
	litellmApiKey?: string
	schema: z.ZodType<Draft>
	builtPrompt: BuiltPrompt
}): Promise<ScriptCallResult<Draft>> {
	const draft = await withInspectionScriptDraft<Draft>(draftIdentity, async () => {
		// the aliases and their prices
		const { aiModel, aiModelAlias, fallbackAiModelAlias } = inspectionScriptModel(litellmApiKey)
		const [prices, fallbackPrices] = await Promise.all([
			inspectionCallPrices(aiModelAlias),
			fallbackAiModelAlias ? inspectionCallPrices(fallbackAiModelAlias) : undefined,
		])

		// Only the default script route can fall back to a different model.
		const servedPrices = (headers: Record<string, string> | undefined): typeof prices =>
			fallbackPrices && toServedAlias(headers, aiModelAlias) === fallbackAiModelAlias ? fallbackPrices : prices

		// the call, priced at the alias that served it. an OpenAI route sends the schema strict, so every key is required
		try {
			const { output, usage, response } = await generateText({
				model: aiModel,
				maxRetries: 0,
				output: Output.object({ schema }),
				prompt: builtPrompt.prompt,
				...PRIVATE_MODEL_OPTIONS,
			})
			return {
				scriptDraft: output,
				costDollars: inspectionScriptCharge(aliasModelCost(usage, servedPrices(response.headers))),
			}
		} catch (error) {
			// keep a rejected, paid draft distinct from a failed request
			if (NoObjectGeneratedError.isInstance(error) && error.usage) {
				return {
					scriptDraft: null,
					costDollars: inspectionScriptCharge(aliasModelCost(error.usage, servedPrices(error.response?.headers))),
				}
			}
			return throwScriptDraftError(error)
		}
	})
	// account for a paid draft even if the script failed validation
	if (!draft.scriptDraft) {
		if (draft.costDollars) {
			await onRejectedDraftCost?.(draft.costDollars)
		}
		throw new RejectedScriptError("The inspection draft did not match the script schema.")
	}
	return { scriptDraft: draft.scriptDraft, costDollars: draft.costDollars }
}

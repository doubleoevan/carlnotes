// the attachment summaries eval's promptfoo provider, which runs the summary writers under test

import { MAX_ATTACHMENT_CONTEXT_CHARS } from "@carlnotes/contracts/topics"
import { generateAttachmentContext, generateImageContext } from "@carlnotes/pipeline/attach"
import { toExtractedAttachment } from "@carlnotes/pipeline/attachExtraction"
import { toDataUrl } from "@carlnotes/server/dataUrl"
import { renderAsync } from "@resvg/resvg-js"
import type { ApiProvider, CallApiContextParams, ProviderResponse } from "promptfoo"
import type { DocumentAttachment, ImageAttachment } from "./attachmentSummariesCases"

// the variables that a case gives the writer. its attachment, a document or an image
export type AttachmentSummariesVariables = DocumentAttachment | ImageAttachment

// the summary writer under test. the writer's output is the summary stored as the attachment's context
export const attachmentSummariesWriter: ApiProvider = {
	id: () => "attachment-summaries-writer",
	callApi: writeCaseAttachmentSummary,
}

// write one case's summary through the same function that the app calls for the attachment's kind
async function writeCaseAttachmentSummary(
	_renderedPrompt: string,
	context?: CallApiContextParams,
): Promise<ProviderResponse> {
	// summarize a document's text on the cheap model
	const attachmentSummariesVariables = context?.vars as AttachmentSummariesVariables
	if (attachmentSummariesVariables.attachmentKind === "document") {
		// follow the worker's extraction, per-chunk summaries and final storage bound
		const { chunks, verbatimContext } = toExtractedAttachment(attachmentSummariesVariables.documentText)
		if (verbatimContext !== null) {
			throw Error("A verbatim document cannot exercise a summary")
		}
		// keep the worker's ordering and character limit
		const summaries = []
		for (const part of chunks) {
			summaries.push(await generateAttachmentContext(part))
		}
		return { output: summaries.join("\n\n").slice(0, MAX_ATTACHMENT_CONTEXT_CHARS), metadata: { summaries } }
	}

	// draw an image's svg as a png, and describe the png on the chat model
	const imagePng = await toImagePng(attachmentSummariesVariables.imageSvg)
	return { output: await generateImageContext(toDataUrl("image/png", imagePng)) }
}

// draw an svg as png bytes. pin the same upright face on every host
export async function toImagePng(imageSvg: string): Promise<Uint8Array> {
	const renderedImage = await renderAsync(imageSvg, {
		font: {
			loadSystemFonts: false,
			defaultFontFamily: "Karla",
			fontFiles: [
				"packages/pipeline/assets/fonts/Karla-Regular.ttf",
				"packages/pipeline/assets/fonts/Karla-SemiBold.ttf",
			],
		},
	})
	return renderedImage.asPng()
}

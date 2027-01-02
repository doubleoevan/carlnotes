// how a link to an offer previews in a chat app: a fixed head and card that name no repository, person or grade

import type { PageHead } from "@carlnotes/contracts/pageHead"
import { toInvitePath } from "@carlnotes/contracts/seo"
import type { CardElement } from "@carlnotes/pipeline/cardElementPng"
import { appUrl } from "@carlnotes/server/appUrl"
import type { Context } from "hono"
import type { AppEnv } from "../currentUser"
import { toCardResponse } from "../share/cardResponse"
import {
	CARD_MUTED_COLOR,
	PREVIEW_TEMPLATE_VERSION,
	toBrandIcon,
	toCardPng,
	toPreviewVersion,
} from "../share/previewImage"

// the words of every offer's head and card
const TRANSFER_PREVIEW_TITLE = "Take over an Inspection on CarlNotes"
const TRANSFER_PREVIEW_DESCRIPTION = "The first full inspection is already done."

// the card's storage key. the words are fixed, so every offer shares one card
const TRANSFER_PREVIEW_KEY = `og/${PREVIEW_TEMPLATE_VERSION}/transfers/${Bun.hash(TRANSFER_PREVIEW_TITLE + TRANSFER_PREVIEW_DESCRIPTION).toString(36)}.png`

/**
 * Returns the head of an offer's page, which is the same for every offer and for an unknown token.
 * The page is never indexed, because its token is a credential.
 */
export function toTransferPageHead(offerToken: string): PageHead {
	return {
		title: TRANSFER_PREVIEW_TITLE,
		cardTitle: TRANSFER_PREVIEW_TITLE,
		description: TRANSFER_PREVIEW_DESCRIPTION,
		canonicalUrl: null,
		cardUrl: `${appUrl()}${toInvitePath(offerToken)}`,
		imageUrl: `${appUrl()}/api/topic-transfers/preview.png?v=${toPreviewVersion(TRANSFER_PREVIEW_KEY)}`,
		feedUrl: null,
		isIndexed: false,
		jsonLd: null,
	}
}

/**
 * Returns the card that every offer's link shows.
 */
export async function toTransferCardResponse(context: Context<AppEnv>): Promise<Response> {
	const cardResponse = await toCardResponse({
		context,
		cardKey: "topic-transfer",
		loadPreview: async () => TRANSFER_PREVIEW_KEY,
		toPreviewCard: (previewKey) => ({ previewKey, renderPng: drawTransferCard }),
	})
	return cardResponse?.response ?? context.json({ error: "not found" }, 404)
}

// draw the brand icon, the title and the description
function drawTransferCard(): Promise<Uint8Array> {
	const titleElement: CardElement = {
		type: "div",
		props: { style: { display: "flex", fontSize: 72, lineHeight: 1.15 }, children: TRANSFER_PREVIEW_TITLE },
	}
	const descriptionElement: CardElement = {
		type: "div",
		props: {
			style: { display: "flex", fontSize: 30, color: CARD_MUTED_COLOR },
			children: TRANSFER_PREVIEW_DESCRIPTION,
		},
	}
	return toCardPng([toBrandIcon(), titleElement, descriptionElement])
}

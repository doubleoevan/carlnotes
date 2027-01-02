// the three ways a topic or a Topic Post gets shared, and the copied confirmation they share between them

import { sendCreateTopicInvite } from "@carlnotes/client/topicClient"
import { useCopyFeedback } from "@carlnotes/core/hooks/useCopyFeedback"
import { toast } from "sonner"
import { copyToClipboard } from "@/lib/clipboard"
import { toInviteUrl } from "@/lib/inviteUrl"
import { canOpenShareSheet, openShareSheet } from "@/lib/shareSheet"
import { COPY_PAGE_LABEL, INVITE_LABEL } from "./ShareOptions"

// what the share menu can do, and the label it shows after a copy lands
export type ShareTopicActions = {
	// the label of whatever was just copied, which the row shows until it clears itself
	copiedLabel: string | null
	copyLink: (label: string, text: string) => Promise<void>
	// the device's own share sheet, for the shared page and for an invite to it
	shareTopic: () => Promise<void>
	shareInvite: () => Promise<void>
}

// the topic, the Topic Post shared in its place, if any, the shared page's name and url, and what a finished share does
type UseShareTopicActionsOptions = {
	topicId: string
	topicPostId?: string
	sharedName: string
	sharedUrl: string
	onShared: () => void
}

/**
 * The actions to send for the share menu. Each one falls back to the clipboard when the device has no sheet to open.
 * A sheet the user actually shared through closes the menu.
 */
export function useShareTopicActions({
	topicId,
	topicPostId,
	sharedName,
	sharedUrl,
	onShared,
}: UseShareTopicActionsOptions): ShareTopicActions {
	const { copiedLabel, markCopied } = useCopyFeedback()

	// copy a link, which may still load, to the clipboard and show a confirmation label
	const copyLink = async (label: string, linkToCopy: string | Promise<string | null>): Promise<void> => {
		if (await copyToClipboard(linkToCopy)) {
			markCopied(label)
		}
	}

	// hand a url to the device's sheet, falling back to the clipboard only where there is no sheet to open.
	// the invite option is offered everywhere now, so a sheet only opens where one is worth offering
	const openSheet = async (text: string, url: string, copiedAs: string): Promise<void> => {
		const shared = canOpenShareSheet() ? await openShareSheet({ title: sharedName, text, url }) : "unavailable"
		if (shared === "unavailable") {
			await copyLink(copiedAs, url)
			return
		}
		// a dismissed sheet is a decision. only a shared one counts as done
		if (shared === "shared") {
			onShared()
		}
	}

	return {
		copiedLabel,
		copyLink,
		shareTopic: () => openSheet(`${sharedName} on CarlNotes`, sharedUrl, COPY_PAGE_LABEL),
		// the invite token is created inside the click. a menu that is never used creates nothing
		shareInvite: async () => {
			// a browser with no sheet copies the url. the copy starts within the press and waits for the invite
			const inviteUrlPromise = createInviteUrl({ topicId, topicPostId })
			if (!canOpenShareSheet()) {
				await copyLink(INVITE_LABEL, inviteUrlPromise)
				return
			}
			// the sheet offers the invite url under its own label. a post's invite follows its topic and opens the post
			const createdInviteUrl = await inviteUrlPromise
			if (createdInviteUrl) {
				const inviteVerb = topicPostId ? "Read" : "Join"
				await openSheet(`${inviteVerb} ${sharedName} on CarlNotes`, createdInviteUrl, INVITE_LABEL)
			}
		},
	}
}

// creates an invite and returns its url, or shows a toast with the reason and returns null
async function createInviteUrl({
	topicId,
	topicPostId,
}: Pick<UseShareTopicActionsOptions, "topicId" | "topicPostId">): Promise<string | null> {
	try {
		// create the invite, unless the user reached the day's invite limit
		const createInviteResult = await sendCreateTopicInvite(topicId, "share-sheet", topicPostId)
		if (createInviteResult === "limited") {
			toast.error("Daily invite limit reached. It resets tomorrow.")
			return null
		}
		return toInviteUrl(createInviteResult.token)
	} catch (error) {
		// report a request that failed
		console.error("invite create failed", error)
		toast.error("That invite didn't get made. Try again.")
		return null
	}
}

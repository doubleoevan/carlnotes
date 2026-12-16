import { toPodcastAppLink } from "@carlnotes/core/lib/podcastFeed"

type PodcastAppAdapter = {
	canOpenURL: (url: string) => Promise<boolean>
	openURL: (url: string) => Promise<unknown>
}

/**
 * Opens a feed only through the selected platform's podcast scheme, without exposing failures containing its token.
 */
export async function openPodcastFeed({
	feedUrl,
	platform,
	adapter,
	isCurrent,
}: {
	feedUrl: string
	platform: string
	adapter: PodcastAppAdapter
	isCurrent: () => boolean
}): Promise<string | null> {
	// resolve the platform link for the current session
	const link = toPodcastAppLink({ platform, feedUrl })
	if (!link || !isCurrent()) {
		return null
	}
	try {
		// check app availability and recheck the session
		const canOpen = await adapter.canOpenURL(link.url)
		if (!isCurrent()) {
			return null
		}
		// explain when there is no handler
		if (!canOpen) {
			return "No podcast app could open this link. Copy the feed link instead."
		}
		// open the link and handle launch errors
		await adapter.openURL(link.url)
		return null
	} catch {
		return "The podcast app did not open. Copy the feed link instead."
	}
}

import { fetchInvitePageHead } from "@carlnotes/client/pageHeadClient"
import { isOfferToken } from "@carlnotes/contracts/topicTransfers"
import { toHeadTags, toNoindexHeadTags } from "@carlnotes/core/lib/pageHead"
import { createFileRoute } from "@tanstack/react-router"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { loadOnServer, readWithDegradedFallback } from "@/lib/loadOnServer"
import { InvitePage } from "@/pages/InvitePage"
import { TopicTransferPage } from "@/pages/TopicTransferPage"

// the join page for an invite url, or the takeover page for the url of a Topic Transfer's offer. the server renders
// only the head and card, and the page renders in the browser
export const Route = createFileRoute("/invite/$token")({
	ssr: "data-only",
	loader: ({ params }) =>
		loadOnServer(() => readWithDegradedFallback(() => fetchInvitePageHead(params.token), null), null),
	// an invite is never in search results, and neither is a token with no live invite
	head: ({ loaderData }) => (loaderData ? toHeadTags(loaderData) : toNoindexHeadTags()),
	component: InviteRoute,
	pendingComponent: CoffeeLoading,
})

// the page that the token opens
function InviteRoute() {
	const { token } = Route.useParams()
	return isOfferToken(token) ? <TopicTransferPage key={token} offerToken={token} /> : <InvitePage />
}

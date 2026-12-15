import { TRUST_LINK } from "@carlnotes/contracts/site"
import { toStaticHeadTags } from "@carlnotes/core/lib/pageHead"
import { createFileRoute } from "@tanstack/react-router"
import { TrustPage } from "@/pages/TrustPage"

// Publish the Trust page with its own canonical URL.
export const Route = createFileRoute("/_layout/trust")({
	head: () =>
		toStaticHeadTags({
			title: TRUST_LINK.label,
			path: TRUST_LINK.href,
			description: "How CarlNotes handles your code and sources, who can see them and how long we keep them.",
		}),
	component: TrustPage,
})

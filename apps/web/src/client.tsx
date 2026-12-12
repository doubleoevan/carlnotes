// the browser entry point, which hydrates the document the server sent
import { StartClient } from "@tanstack/react-start/client"
import { StrictMode, startTransition } from "react"
import { hydrateRoot } from "react-dom/client"
import { keepOpenedTopicPostsInLocalStorage } from "./lib/openedTopicPostStorage"
import { reloadOnStaleBundle } from "./lib/staleBundleReload"

// Reload once when a dynamic import fails after deployment.
reloadOnStaleBundle()

// keep the link Topic Post ids between page loads
keepOpenedTopicPostsInLocalStorage()

// hydrate the whole document in a transition, which yields to user input
startTransition(() => {
	hydrateRoot(
		document,
		<StrictMode>
			<StartClient />
		</StrictMode>,
	)
})

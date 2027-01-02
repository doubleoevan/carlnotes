import { startGithubInstallation } from "@carlnotes/client/inspectionClient"
import { useNavigate } from "@tanstack/react-router"
import { useEffect } from "react"
import { toast } from "sonner"
import { takeGithubReturnPath } from "@/stores/githubReturnPathStore"

/**
 * Handles the Topics page's addresses for a new inspection. `?inspect=new` opens the new inspection dialog.
 * `?inspect=connect` opens GitHub, which returns to `?inspect=connected`. The return leads to the page that asked for
 * the connection, or opens the dialog.
 */
export function useInspectParameter({
	isSignedIn,
	setShowInspection,
}: {
	isSignedIn: boolean
	setShowInspection: (isInspectionShown: boolean) => void
}): void {
	const navigate = useNavigate()
	useEffect(() => {
		if (!isSignedIn) {
			return
		}

		// read which of the addresses is open
		const url = new URL(window.location.href)
		const inspectAction = url.searchParams.get("inspect")
		if (inspectAction !== "new" && inspectAction !== "connect" && inspectAction !== "connected") {
			return
		}

		// drop the parameter from the address, so that a reload doesn't repeat the step
		url.searchParams.delete("inspect")
		window.history.replaceState(window.history.state, "", url)

		// only a return from GitHub leads to the page that the tab kept. the other addresses drop that page
		const githubReturnPath = takeGithubReturnPath()
		if (inspectAction === "connect") {
			void startGithubInstallation()
				.then((installationUrl) => window.location.assign(installationUrl))
				.catch(() => toast.error("Couldn’t connect GitHub."))
			return
		}

		if (inspectAction === "connected" && githubReturnPath) {
			void navigate({ to: githubReturnPath, replace: true })
		} else {
			setShowInspection(true)
		}
	}, [isSignedIn, navigate, setShowInspection])
}

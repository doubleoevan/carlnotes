import { fetchMediaStorageOrigin } from "@carlnotes/client/mediaStorageClient"

// MCP loads its tokenized sources from the host's detail read.
export const canPrepareMediaFromSummary = !import.meta.env.CARLNOTES_MCP_VIEW

let connecting: Promise<void> | undefined

/** A play control's first intent warms the anonymous connection its storage redirect will use. */
export function preconnectMedia(): void {
	if (!canPrepareMediaFromSummary) {
		return
	}
	connecting ??= fetchMediaStorageOrigin()
		.then((origin) => {
			if (!origin || !/^https?:$/.test(new URL(origin).protocol)) {
				return
			}
			const link = document.createElement("link")
			link.rel = "preconnect"
			link.href = new URL(origin).origin
			document.head.append(link)
		})
		.catch(() => {
			connecting = undefined
		})
}

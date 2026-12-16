// a signed-in download opened in the system preview, with the downloaded copies deleted when the view leaves

import { fetchApi, readApiErrorMessage } from "@carlnotes/client/apiClient"
import { fetch as expoFetch } from "expo/fetch"
import { Directory, File, Paths } from "expo-file-system"
import { useEffect, useRef } from "react"
import { DOWNLOADED_PREVIEW_FOLDER, deletePickedFile } from "./pickedFileCache"

/**
 * Returns the call that downloads a file through the app's signed-in session and opens it in the system preview.
 * The downloaded copies are deleted when the calling view unmounts.
 */
export function useDownloadedFilePreview(): (download: { path: string; filename: string }) => Promise<void> {
	// keep files available while the system preview is open, then remove them with the calling view
	const downloads = useRef(new AbortController())
	const downloadedFilesRef = useRef<File[]>([])
	useEffect(() => {
		const controller = new AbortController()
		downloads.current = controller
		return () => {
			controller.abort()
			// delete the downloads this view wrote
			for (const file of downloadedFilesRef.current.splice(0)) {
				deletePickedFile(file)
			}
		}
	}, [])

	// download before opening the preview. private files never depend on the browser's separate session
	return async ({ path, filename }) => {
		const { signal } = downloads.current
		const response = await fetchApi(
			path,
			{},
			(url, options) =>
				expoFetch(String(url), {
					headers: options?.headers,
					credentials: options?.credentials,
					signal,
				}) as unknown as Promise<Response>,
		)
		if (!response.ok) {
			throw new Error((await readApiErrorMessage(response)) ?? "That file could not be downloaded.")
		}
		// Expo supplies a streaming body while the shared client handles authentication and retries.
		if (signal.aborted) {
			await response.body?.cancel()
			return
		}

		// write the download to a tracked preview file in the folder a launch or an account change empties
		const safeFilename = filename.replace(/[/\\]/g, "_")
		let file: File
		try {
			// Keep the response cancellable if the native filesystem cannot create a preview.
			const folder = new Directory(Paths.cache, DOWNLOADED_PREVIEW_FOLDER)
			folder.create({ idempotent: true })
			file = new File(folder, `${Date.now()}-${safeFilename}`)
		} catch (error) {
			await response.body?.cancel().catch(() => {})
			throw error
		}
		await writePreviewFile(file, response, signal)

		// A close during the final write must remove the partial download and never open a preview.
		if (signal.aborted) {
			deletePickedFile(file)
			return
		}
		downloadedFilesRef.current.push(file)
		await file.preview({ title: filename })
	}
}

async function writePreviewFile(file: File, response: Response, signal: AbortSignal): Promise<void> {
	// Await each chunk so download progress cannot outrun the native file writer.
	const reader = response.body?.getReader()
	const cancel = (): void => {
		void reader?.cancel().catch(() => {})
	}
	// cancel the reader when the signal fires
	signal.addEventListener("abort", cancel, { once: true })
	try {
		let append = false
		while (reader && !signal.aborted) {
			// stop reading at the end of the stream or on abort
			const { done, value } = await reader.read()
			if (done || signal.aborted) {
				break
			}
			// append chunks after the initial write
			await file.write(value, { append })
			append = true
		}
		// create an empty file for an empty response
		if (!append && !signal.aborted) {
			await file.write(new Uint8Array())
		}
	} catch (error) {
		// remove the partial file on failure
		deletePickedFile(file)
		throw error
	} finally {
		// detach the abort handler and cancel the stream
		signal.removeEventListener("abort", cancel)
		await reader?.cancel().catch(() => {})
	}
}

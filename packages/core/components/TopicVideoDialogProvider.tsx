import { createContext, Fragment, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react"

// The player and its pending media request belong to the open dialog, independently of its launching page.
type OpenFilm = { render: (close: () => void) => ReactNode; release?: () => void }
const TopicVideoSurfaceContext = createContext(true)

/** A page surface yields the playing film to the open dialog. */
export function useCanShowTopicVideo() {
	return useContext(TopicVideoSurfaceContext)
}

const TopicVideoDialogContext = createContext<((film: OpenFilm) => void) | null>(null)

function useDialogState() {
	const [film, setFilm] = useState<OpenFilm | null>(null)
	const current = useRef<OpenFilm | null>(null)
	const generation = useRef(0)

	// Closing, replacing, or leaving the entire app releases the current media request exactly once.
	const release = useCallback(() => {
		current.current?.release?.()
		current.current = null
	}, [])
	useEffect(() => release, [release])
	const open = useCallback(
		(next: OpenFilm) => {
			release()
			current.current = next
			generation.current++
			setFilm(next)
		},
		[release],
	)
	const close = useCallback(() => {
		release()
		setFilm(null)
	}, [release])
	return { open, close, dialog: film ? <Fragment key={generation.current}>{film.render(close)}</Fragment> : null }
}

/** Owns the open film above the routes, and closes it when the signed-in account changes. */
export function TopicVideoDialogProvider({ children, viewerId }: { children: ReactNode; viewerId: string | null }) {
	const { open, close, dialog } = useDialogState()
	const [viewer, setViewer] = useState(viewerId)
	if (viewer !== viewerId) {
		setViewer(viewerId)
		close()
	}
	return (
		<TopicVideoDialogContext.Provider value={open}>
			<TopicVideoSurfaceContext.Provider value={!dialog}>{children}</TopicVideoSurfaceContext.Provider>
			{dialog}
		</TopicVideoDialogContext.Provider>
	)
}

/** Standalone Nightshift and embedded views can open the same dialog without an app shell. */
export function useTopicVideoDialog() {
	const openInApp = useContext(TopicVideoDialogContext)
	const local = useDialogState()
	return { open: openInApp ?? local.open, dialog: local.dialog }
}

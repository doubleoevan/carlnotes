import { type ComponentType, useEffect, useState } from "react"
import { LazyDialogFrame, type LazyDialogFrameProps } from "@/components/common/LazyDialogFrame"

// the frame that shows a lazy dialog's loading and failed states: the dialog frame, unless the content sits inside a
// dialog or a popover that is already open
type LazyDialogOptions = { Frame?: ComponentType<LazyDialogFrameProps> }

/** Intent and open share the same import. A failed import can be retried without replacing the page. */
export function lazyDialog<Props extends object>(
	load: () => Promise<ComponentType<Props>>,
	{ Frame = LazyDialogFrame }: LazyDialogOptions = {},
) {
	let pending: Promise<ComponentType<Props>> | undefined
	let loaded: ComponentType<Props> | undefined
	const loadDialog = () => {
		pending ??= load()
			.then((Dialog) => {
				loaded = Dialog
				return Dialog
			})
			.catch((error) => {
				pending = undefined
				throw error
			})
		return pending
	}

	// Each dialog has a stable identity while it loads or retries.
	// biome-ignore lint/correctness/noComponentHookFactories: The factory is called at module scope.
	function LazyDialog(props: Props & { onClose?: () => void }) {
		const [Dialog, setDialog] = useState<ComponentType<Props> | undefined>(() => loaded)
		const [failed, setFailed] = useState(false)
		const [isDialogShown, setIsDialogShown] = useState(() => Boolean(loaded))
		useEffect(() => {
			if (Dialog || failed) {
				return
			}
			let active = true
			void loadDialog().then(
				(component) => {
					if (active) {
						setDialog(() => component)
					}
				},
				() => {
					if (active) {
						setFailed(true)
					}
				},
			)
			return () => {
				active = false
			}
		}, [Dialog, failed])

		// the frame closes first, and the dialog opens a tick later, once Radix has given focus back to the opener, so
		// the dialog returns focus to the opener too when it closes
		useEffect(() => {
			if (!Dialog || isDialogShown) {
				return
			}
			const showTimer = setTimeout(() => setIsDialogShown(true), 0)
			return () => clearTimeout(showTimer)
		}, [Dialog, isDialogShown])
		if (Dialog) {
			return isDialogShown ? <Dialog {...props} /> : null
		}
		return <Frame isFailed={failed} onClose={props.onClose} onRetry={() => setFailed(false)} />
	}
	return {
		Dialog: LazyDialog,
		preload: () => {
			void loadDialog().catch(() => undefined)
		},
	}
}

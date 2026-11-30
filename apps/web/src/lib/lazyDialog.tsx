import { type ComponentType, useEffect, useState } from "react"
import { Button } from "@/components/primitives/button"

/** Intent and open share the same import. A failed import can be retried without replacing the page. */
export function lazyDialog<Props extends object>(load: () => Promise<ComponentType<Props>>) {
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
		if (Dialog) {
			return <Dialog {...props} />
		}
		if (failed) {
			return (
				<div className="flex items-center gap-2">
					{props.onClose && (
						<Button variant="ghost" onClick={props.onClose}>
							Cancel
						</Button>
					)}
					<Button onClick={() => setFailed(false)}>Try again</Button>
				</div>
			)
		}
		return null
	}
	return {
		Dialog: LazyDialog,
		preload: () => {
			void loadDialog().catch(() => undefined)
		},
	}
}

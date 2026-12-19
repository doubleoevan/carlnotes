import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/primitives/dialog"

// whether the load failed, the close that Cancel and the frame's own close call, and the retry that Try again calls
export type LazyDialogFrameProps = { isFailed: boolean; onClose?: () => void; onRetry: () => void }

// the failed load's title and the line under it
const LAZY_DIALOG_FAILED_TITLE = "That didn't load"
const LAZY_DIALOG_FAILED_DESCRIPTION = "Carl couldn't load this. Try again."

/**
 * The dialog frame a lazy dialog shows until its own dialog loads: the loading state, or the failed load's title with
 * Cancel and Try again. Closing it closes the dialog.
 */
export function LazyDialogFrame({ isFailed, onClose, onRetry }: LazyDialogFrameProps) {
	return (
		<Dialog open onOpenChange={(isOpen) => !isOpen && onClose?.()}>
			<DialogContent className="sm:max-w-sm" hideCloseButton={!onClose} aria-busy={!isFailed}>
				{isFailed ? (
					<>
						<DialogTitle>{LAZY_DIALOG_FAILED_TITLE}</DialogTitle>
						<DialogDescription>{LAZY_DIALOG_FAILED_DESCRIPTION}</DialogDescription>
						<DialogFooter>
							<LazyDialogFailedButtons onClose={onClose} onRetry={onRetry} />
						</DialogFooter>
					</>
				) : (
					<>
						{/* a screen reader names the frame while the dialog loads */}
						<DialogTitle className="sr-only">Loading</DialogTitle>
						<DialogDescription className="sr-only">The dialog is loading.</DialogDescription>
						<CoffeeLoading className="min-h-24" />
					</>
				)}
			</DialogContent>
		</Dialog>
	)
}

/**
 * The frame for content that loads inside a dialog or a popover that is already open: nothing while it loads, and
 * Cancel and Try again in place if the load fails.
 */
export function InlineLazyDialogFrame({ isFailed, onClose, onRetry }: LazyDialogFrameProps) {
	return isFailed ? <LazyDialogFailedButtons onClose={onClose} onRetry={onRetry} /> : null
}

// Cancel, if the dialog can close, and Try again, which loads the dialog again
function LazyDialogFailedButtons({ onClose, onRetry }: { onClose?: () => void; onRetry: () => void }) {
	return (
		<div className="flex items-center gap-2">
			{onClose && (
				<Button variant="ghost" onClick={onClose}>
					Cancel
				</Button>
			)}
			<Button onClick={onRetry}>Try again</Button>
		</div>
	)
}

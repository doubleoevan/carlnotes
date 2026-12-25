import { cn } from "@carlnotes/nightshift/classNames"
import type * as React from "react"
import { useState } from "react"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/primitives/dialog"

/**
 * The confirmation dialog an action opens before it commits, with a question, a body saying what the action does, and an onConfirm callback.
 * The confirm is destructive unless the caller says otherwise, an optional second choice sits beside it, and Cancel
 * may sit apart at the left.
 */
export function ConfirmDialog({
	title,
	confirmLabel,
	confirmVariant = "destructive",
	alternateLabel,
	cancelLabel,
	onConfirm,
	onAlternate,
	isCancelAtStart = false,
	onClose,
	children,
}: {
	title: string
	confirmLabel: string
	confirmVariant?: "destructive" | "default"
	alternateLabel?: string
	cancelLabel: string
	// Cancel as an outlined button apart at the left
	isCancelAtStart?: boolean
	onConfirm: () => void | Promise<void>
	onAlternate?: () => void | Promise<void>
	onClose: () => void
	// what the action does, as prose the caller writes
	children: React.ReactNode
}) {
	const [isPending, setIsPending] = useState(false)

	// run the chosen action once, and ignore every button until it settles
	const runOnce = async (action: () => void | Promise<void>): Promise<void> => {
		if (isPending) {
			return
		}
		setIsPending(true)
		try {
			await action()
		} finally {
			setIsPending(false)
		}
	}

	// the cancel button closes the dialog unless the action is still running
	const handleCancel = (): void => {
		if (!isPending) {
			onClose()
		}
	}

	return (
		<Dialog open onOpenChange={(isOpen) => !isOpen && !isPending && onClose()}>
			<DialogContent className="sm:max-w-md" isCloseButtonDisabled={isPending}>
				<DialogTitle>{title}</DialogTitle>
				<DialogDescription>{children}</DialogDescription>
				<DialogFooter>
					{/* aria-disabled instead of disabled, so the focused button keeps focus while the action runs. Cancel may be
					an outlined button apart at the left */}
					<Button
						variant={isCancelAtStart ? "outline" : "ghost"}
						className={cn(isCancelAtStart && "mr-auto")}
						onClick={handleCancel}
						aria-disabled={isPending}
					>
						{cancelLabel}
					</Button>
					{alternateLabel && onAlternate && (
						<Button variant="outline" onClick={() => runOnce(onAlternate)} aria-disabled={isPending}>
							{alternateLabel}
						</Button>
					)}
					<Button variant={confirmVariant} onClick={() => runOnce(onConfirm)} aria-disabled={isPending}>
						{confirmLabel}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

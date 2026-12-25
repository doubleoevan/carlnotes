import type { ReactNode } from "react"

// the props of each app's confirmation dialog, as a shared component's Confirm element takes them: the destructive
// confirm by default, or a plain one, an optional second choice beside it, and whether Cancel is an outlined button
// apart at the start
export type ConfirmElementProps = {
	title: string
	children: ReactNode
	confirmLabel: string
	confirmVariant?: "destructive" | "default"
	alternateLabel?: string
	cancelLabel: string
	isCancelAtStart?: boolean
	onConfirm: () => Promise<void>
	onAlternate?: () => Promise<void>
	onClose: () => void
}

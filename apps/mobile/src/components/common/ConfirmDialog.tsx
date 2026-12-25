import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react"
import { Alert } from "react-native"

// the alert's copy and callbacks: a destructive confirm unless the caller says otherwise, and an optional second choice
type ConfirmAlertProps = {
	title: string
	children: ReactNode
	confirmLabel: string
	confirmVariant?: "destructive" | "default"
	alternateLabel?: string
	cancelLabel?: string
	onConfirm: () => void | Promise<void>
	onAlternate?: () => void | Promise<void>
	onClose?: () => void
}

/**
 * Presents the shared confirmation copy in the platform's confirmation alert.
 */
export function ConfirmDialog({
	title,
	children,
	confirmLabel,
	confirmVariant,
	alternateLabel,
	cancelLabel = "Cancel",
	onConfirm,
	onAlternate,
	onClose,
}: ConfirmAlertProps & { onConfirm: () => Promise<void>; onClose: () => void }) {
	// retain the latest callbacks without reopening an already presented alert
	const callbacks = useRef({ onConfirm, onAlternate, onClose })
	useLayoutEffect(() => {
		callbacks.current = { onConfirm, onAlternate, onClose }
	}, [onConfirm, onAlternate, onClose])

	// present the committed confirmation copy
	const hasAlternate = Boolean(onAlternate)
	useEffect(() => {
		showConfirmAlert({
			title,
			children,
			confirmLabel,
			confirmVariant,
			alternateLabel,
			cancelLabel,
			onConfirm: () => callbacks.current.onConfirm(),
			onAlternate: hasAlternate ? () => callbacks.current.onAlternate?.() : undefined,
			onClose: () => callbacks.current.onClose(),
		})
	}, [title, children, cancelLabel, confirmLabel, confirmVariant, alternateLabel, hasAlternate])
	return null
}

/**
 * Asks before an action runs, for a press handler that holds no dialog state.
 */
export function showConfirmAlert({
	title,
	children,
	confirmLabel,
	confirmVariant = "destructive",
	alternateLabel,
	cancelLabel = "Cancel",
	onConfirm,
	onAlternate,
	onClose,
}: ConfirmAlertProps): void {
	// the second choice, if the caller gives one, sits between Cancel and the confirm
	const alternateButtons =
		alternateLabel && onAlternate ? [{ text: alternateLabel, onPress: () => void onAlternate() }] : []
	Alert.alert(
		title,
		typeof children === "string" ? children : undefined,
		[
			{ text: cancelLabel, style: "cancel", onPress: onClose },
			...alternateButtons,
			{
				text: confirmLabel,
				style: confirmVariant === "destructive" ? "destructive" : "default",
				onPress: () => {
					void onConfirm()
				},
			},
		],
		{ cancelable: true, onDismiss: onClose },
	)
}

import { useFocusEffect } from "expo-router"
import { useCallback, useEffect, useState } from "react"
import { AppState } from "react-native"

/**
 * Tracks whether the screen is focused and the app is active.
 */
export function useIsScreenActive(): boolean {
	return useScreenActivity().isActive
}

/** Separates route focus from foreground activity so native fullscreen and floating films can keep their view. */
export function useScreenActivity(): { isFocused: boolean; isActive: boolean } {
	// track route focus
	const [isFocused, setIsFocused] = useState(false)
	useFocusEffect(
		useCallback(() => {
			setIsFocused(true)
			return () => setIsFocused(false)
		}, []),
	)
	// track app activity
	const [isForeground, setIsForeground] = useState(AppState.currentState === "active")
	useEffect(() => {
		const appStateSubscription = AppState.addEventListener("change", (appState) =>
			setIsForeground(appState === "active"),
		)
		return () => appStateSubscription.remove()
	}, [])
	return { isFocused, isActive: isFocused && isForeground }
}

// the mobile component browser, a route only a development build shows

import AsyncStorage from "@react-native-async-storage/async-storage"
import type { InitialSelection } from "@storybook/react-native"
import { useLocalSearchParams } from "expo-router"
import { lazy, Suspense, useEffect, useMemo } from "react"
import { restoreTheme } from "@/theme"
import { createFocusedStorybook } from "../.rnstorybook/focusedStorybook"
import { NIGHTSHIFT_STORYBOOK_THEME, NightshiftStorybookUI } from "../.rnstorybook/manager"
import { createTopicMemoriesStorybook } from "../.rnstorybook/topicMemoriesStorybook"

export default function StorybookScreen() {
	// a direct story link opens its canvas without changing the browser's last selection
	const { story, theme } = useLocalSearchParams<{ story?: string; theme?: string }>()
	const topicMemoryStoryId = story === "owner" || story === "read-only" || story === "empty" ? story : undefined
	const StorybookUI = useMemo(() => {
		if (topicMemoryStoryId) {
			return createTopicMemoriesStorybook(`topic-topicmemoriesdialog--${topicMemoryStoryId}`)
		}
		const selected = story ? createFocusedStorybook(story, theme) : null
		if (selected) {
			return selected
		}

		// Only the full browser reads its last selection. A catalog link opens its own canvas.
		return lazy(async () => {
			const { view } = await import("../.rnstorybook/storybook.requires")
			return {
				default: view.getStorybookUI({
					storage: AsyncStorage,
					theme: NIGHTSHIFT_STORYBOOK_THEME,
					CustomUIComponent: NightshiftStorybookUI,
					...(story && {
						initialSelection: story as InitialSelection,
						onDeviceUI: false,
						shouldPersistSelection: false,
					}),
				}),
			}
		})
	}, [topicMemoryStoryId, story, theme])

	// restore the app's appearance once the component browser closes
	useEffect(() => () => void restoreTheme(), [])
	return (
		<Suspense fallback={null}>
			<StorybookUI />
		</Suspense>
	)
}

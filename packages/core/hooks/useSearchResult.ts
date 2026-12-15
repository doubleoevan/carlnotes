import type { SearchRow } from "@carlnotes/contracts/search"
import { useState } from "react"
import { visitAction } from "../lib/visitActions"

/** Counts a search selection on a title press or when its popup first opens. */
export function useSearchResult(
	searchResultKind: SearchRow["kind"],
	searchResultRank: number,
): {
	trackOpen: () => void
	onPress: (() => void) | undefined
	popup: { isOpen: boolean; onOpenChange: (isPopupOpen: boolean) => void }
} {
	// count a title independently from the row’s popup
	const [isSearchResultOpen, setSearchResultOpen] = useState(false)
	const trackSearchResultOpen = (): void =>
		visitAction("visit_search_result_opened", { kind: searchResultKind, rank: searchResultRank })
	// count only transitions from closed to open
	const handleResultOpenChange = (isPopupOpen: boolean): void => {
		if (isPopupOpen && !isSearchResultOpen) {
			trackSearchResultOpen()
		}
		setSearchResultOpen(isPopupOpen)
	}

	// let only a Topic or Topic Post open a popup on a row press
	const handleResultPress =
		searchResultKind === "topic" || searchResultKind === "topicPost" ? () => handleResultOpenChange(true) : undefined
	return {
		trackOpen: trackSearchResultOpen,
		onPress: handleResultPress,
		popup: { isOpen: isSearchResultOpen, onOpenChange: handleResultOpenChange },
	}
}

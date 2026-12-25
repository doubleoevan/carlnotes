import { fetchProfile, fetchProfileRankChoicesPage } from "@carlnotes/client/profileClient"
import type { ProfileResponse } from "@carlnotes/contracts/profilePage"
import { useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { useEffect } from "react"
import {
	type ProfileRankItems,
	toProfileRankDialogItems,
	toRankChoiceItems,
	toRankChoicesSection,
} from "../lib/profileSections"
import type { RankedNoun } from "../lib/rankDialog"

// whose profile a rank dialog orders, what it ranks, and the profile if the page already holds it
type UseProfileRankItemsOptions = { userId: string; rankedNoun: RankedNoun; profile?: ProfileResponse }

// the dialog's rows, null until every featured one has loaded, whether they failed to load, the read of more choices,
// absent if none are left, a read is running, or the last one failed, and the read of the choices again after a save
type ProfileRankItemsRead = {
	profileRankItems: ProfileRankItems | null
	isLoadFailed: boolean
	loadMoreChoices?: () => void
	reloadChoices: () => void
}

// a dialog reads its rows once each time it opens
const RANK_ITEMS_QUERY_OPTIONS = { staleTime: Number.POSITIVE_INFINITY, gcTime: 0, retry: false } as const

/**
 * Loads the rows of a person's rank dialog: from the profile if it holds the whole section, and otherwise the person's
 * topics or Topic Posts a page at a time.
 */
export function useProfileRankItems({ userId, rankedNoun, profile }: UseProfileRankItemsOptions): ProfileRankItemsRead {
	// the profile, read if the page does not hold it and the section is not read by pages
	const rankChoicesSection = toRankChoicesSection(rankedNoun, profile)
	const profileQuery = useQuery({
		...RANK_ITEMS_QUERY_OPTIONS,
		queryKey: ["profile-rank-items", userId],
		queryFn: async () => {
			const fetchedProfile = await fetchProfile(userId)
			if (!fetchedProfile) {
				throw new Error("the profile is missing")
			}
			return fetchedProfile
		},
		enabled: rankChoicesSection === null && !profile,
	})

	// the pages of choices, the featured ones first
	const choicesQuery = useInfiniteQuery({
		...RANK_ITEMS_QUERY_OPTIONS,
		queryKey: ["profile-rank-choices", userId, rankChoicesSection],
		queryFn: ({ pageParam }) => fetchProfileRankChoicesPage(rankChoicesSection ?? "topics", pageParam),
		initialPageParam: 0,
		getNextPageParam: (lastPage) => lastPage.nextPage,
		enabled: rankChoicesSection !== null,
	})
	const { data: rankChoicesData, hasNextPage, isFetching, isError, fetchNextPage, refetch } = choicesQuery

	// the featured rows go on past the last page read if that page ends with one
	const hasLoadedFeaturedItems = !hasNextPage || !rankChoicesData?.pages.at(-1)?.rankChoices.at(-1)?.isFeatured
	useEffect(() => {
		if (rankChoicesData && !hasLoadedFeaturedItems && !isFetching && !isError) {
			void fetchNextPage()
		}
	}, [rankChoicesData, hasLoadedFeaturedItems, isFetching, isError, fetchNextPage])

	// the rows from the pages of choices. a page that failed to load is not read again
	if (rankChoicesSection !== null) {
		const profileRankItems =
			rankChoicesData && hasLoadedFeaturedItems ? toRankChoiceItems(rankChoicesSection, rankChoicesData.pages) : null
		return {
			profileRankItems,
			isLoadFailed: isError && !profileRankItems,
			loadMoreChoices: hasNextPage && !isFetching && !isError ? () => void fetchNextPage() : undefined,
			reloadChoices: () => void refetch(),
		}
	}

	// the rows from the profile, which its page reloads
	const loadedProfile = profile ?? profileQuery.data
	return {
		profileRankItems: loadedProfile ? toProfileRankDialogItems(rankedNoun, loadedProfile) : null,
		isLoadFailed: profileQuery.isError,
		reloadChoices: () => undefined,
	}
}

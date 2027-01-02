import type { ProfileResponse } from "@carlnotes/contracts/profilePage"
import { HOME_FEATURED_LIMIT } from "@carlnotes/contracts/topicPayloads"
import { type ComponentType, type ReactNode, useEffect, useRef, useState } from "react"
import { useProfileRankItems } from "../hooks/useProfileRankItems"
import { sendProfileOrderMoves } from "../lib/profileSections"
import {
	type FeaturedOrderMove,
	type RankDialogLabels,
	type RankedItem,
	type RankedNoun,
	toProfileRankDialogLabels,
} from "../lib/rankDialog"

// one row of the working order as a platform draws it: the item, its position from one, and what its controls do
export type RankDialogRowProps = {
	rankedItem: RankedItem
	position: number
	// whether the row is the page's own item, which a check marks
	isPageItem: boolean
	isDragged: boolean
	removeLabel: string
	// move the page's item to this row. absent in a dialog with no page item
	onSelect?: () => void
	// move the row one step up or down, and the pointer drag a platform with one reports
	onStep: (step: -1 | 1) => void
	onDragStart: () => void
	onDragOver: (overIndex: number) => void
	onDragEnd: () => void
	onRemove: () => void
}

// the platform elements of a rank dialog: its frame with the confirmation it opens, the list of rows, one row, the
// picker that adds a row, the empty line, and the footer's Cancel and Save
export type RankDialogElements = {
	Frame: ComponentType<{ title: string; removeConfirm: ReactNode; onClose: () => void; children: ReactNode }>
	List: ComponentType<{ children: ReactNode }>
	Row: ComponentType<RankDialogRowProps>
	AddPicker: ComponentType<{
		label: string
		addableItems: RankedItem[]
		onAdd: (addedItem: RankedItem) => void
		// the picker's list scrolled to its end. absent once every item has loaded
		onEndReached?: () => void
	}>
	EmptyText: ComponentType<{ children: string }>
	Footer: ComponentType<{ isSaving: boolean; onCancel: () => void; onSave: () => void }>
	RemoveConfirm: ComponentType<{ title: string; text: string; onConfirm: () => void; onClose: () => void }>
}

type RankDialogProps = {
	labels: RankDialogLabels
	// the featured rows in their saved order
	featuredItems: RankedItem[]
	// the page's own item, appended if it is not featured yet, which a row press moves
	pageItem?: RankedItem
	isPageItemFeatured?: boolean
	// every item the dialog may add, featured or not, and the most rows the order holds
	candidateItems?: RankedItem[]
	limit?: number
	// load more candidates. absent while they load, after a failed load, and once all have loaded
	onLoadMoreCandidates?: () => void
	onSave: (featuredOrderMoves: FeaturedOrderMove[]) => Promise<void>
	onClose: () => void
	elements: RankDialogElements
}

/**
 * The list that orders featured topics, films, podcast episodes, or Topic Posts, for the home's featured items and for a
 * profile's. Rows move by a drag or a step, the order is sent on Save, and Save is enabled whether or not a row moved.
 * The X on a featured row asks first, then removes it at once. The X on a row that is not saved yet only drops it.
 */
export function RankDialog({
	labels,
	featuredItems,
	pageItem,
	isPageItemFeatured = false,
	candidateItems = [],
	limit = HOME_FEATURED_LIMIT,
	onLoadMoreCandidates,
	onSave,
	onClose,
	elements,
}: RankDialogProps) {
	const { Frame, List, Row, AddPicker, EmptyText, Footer, RemoveConfirm } = elements

	// Show the positions an edit will keep on an older, oversized order.
	const [rankedItems, setRankedItems] = useState(() =>
		pageItem && !isPageItemFeatured && featuredItems.length < limit
			? [...featuredItems, pageItem]
			: featuredItems.slice(0, limit),
	)
	const [draggedItemIndex, setDraggedItemIndex] = useState<number | null>(null)
	const [isSaving, setIsSaving] = useState(false)

	// the featured row whose X asks before it is removed
	const [removingItem, setRemovingItem] = useState<RankedItem | null>(null)

	// move one row to a new index, the one edit that the drag and the step both make
	const moveItem = (fromIndex: number, toIndex: number): void => {
		setRankedItems((currentOrder) => {
			const nextOrder = [...currentOrder]
			const [movedItem] = nextOrder.splice(fromIndex, 1)
			if (movedItem) {
				nextOrder.splice(toIndex, 0, movedItem)
			}
			return nextOrder
		})
	}

	// move the dragged row to where the pointer is. the list shows the drop as it happens
	const handleDragOver = (overIndex: number): void => {
		if (draggedItemIndex === null || draggedItemIndex === overIndex) {
			return
		}
		moveItem(draggedItemIndex, overIndex)
		setDraggedItemIndex(overIndex)
	}

	// move one row a step, unless it is already at that end
	const handleStep = (fromIndex: number, step: -1 | 1): void => {
		const toIndex = fromIndex + step
		if (toIndex >= 0 && toIndex < rankedItems.length) {
			moveItem(fromIndex, toIndex)
		}
	}

	// move the page's item to the pressed row, adding it back first if the X dropped it
	const handleMovePageItem = (movedPageItem: RankedItem, toIndex: number): void => {
		setRankedItems((currentOrder) => {
			if (currentOrder.length >= limit && !currentOrder.some((item) => item.id === movedPageItem.id)) {
				return currentOrder
			}
			const withoutPageItem = currentOrder.filter((rankedItem) => rankedItem.id !== movedPageItem.id)
			withoutPageItem.splice(toIndex, 0, movedPageItem)
			return withoutPageItem
		})
	}

	// the X on a featured row asks first. the X on a row that is not saved yet only drops it
	const handleRemoveItem = (rankedItem: RankedItem): void => {
		if (featuredItems.some((featuredItem) => featuredItem.id === rankedItem.id)) {
			setRemovingItem(rankedItem)
			return
		}
		setRankedItems(rankedItems.filter((keptItem) => keptItem.id !== rankedItem.id))
	}

	// clear the confirmed row at once and drop it from the list. the rest of the list waits for Save, and a failed
	// clear keeps the row
	const handleConfirmRemoveItem = async (removedItem: RankedItem): Promise<void> => {
		setRemovingItem(null)
		setIsSaving(true)
		try {
			await onSave([{ id: removedItem.id, position: 0 }])
			setRankedItems((currentOrder) => currentOrder.filter((keptItem) => keptItem.id !== removedItem.id))
		} catch {
			// the row stays after a failed clear
		} finally {
			setIsSaving(false)
		}
	}

	// send the order top to bottom, and close the dialog once it saves
	const handleSave = async (): Promise<void> => {
		const featuredOrderMoves = rankedItems.map((rankedItem, index) => ({ id: rankedItem.id, position: index + 1 }))
		setIsSaving(true)
		try {
			await onSave(featuredOrderMoves)
			onClose()
		} catch {
			// keep the dialog open after a failed save
		} finally {
			setIsSaving(false)
		}
	}

	// the items the picker offers: every candidate not in the working order, while the order is under its limit
	const isUnderLimit = rankedItems.length < limit
	const addableItems = isUnderLimit
		? candidateItems.filter((candidateItem) => !rankedItems.some((rankedItem) => rankedItem.id === candidateItem.id))
		: []

	// the picker hides with nothing to add, so load more once every candidate loaded so far is in the order
	const hasAddedAllCandidates = isUnderLimit && addableItems.length === 0
	useEffect(() => {
		if (hasAddedAllCandidates) {
			onLoadMoreCandidates?.()
		}
	}, [hasAddedAllCandidates, onLoadMoreCandidates])
	return (
		<Frame
			title={labels.title}
			onClose={onClose}
			removeConfirm={
				removingItem && (
					<RemoveConfirm
						title={labels.removeConfirmTitle}
						text={labels.toRemoveConfirmText(removingItem.label)}
						onConfirm={() => void handleConfirmRemoveItem(removingItem)}
						onClose={() => setRemovingItem(null)}
					/>
				)
			}
		>
			<List>
				{rankedItems.map((rankedItem, index) => (
					<Row
						key={rankedItem.id}
						rankedItem={rankedItem}
						position={index + 1}
						isPageItem={rankedItem.id === pageItem?.id}
						isDragged={draggedItemIndex === index}
						removeLabel={labels.toRemoveLabel(rankedItem.label)}
						onSelect={pageItem ? () => handleMovePageItem(pageItem, index) : undefined}
						onStep={(step) => handleStep(index, step)}
						onDragStart={() => setDraggedItemIndex(index)}
						onDragOver={handleDragOver}
						onDragEnd={() => setDraggedItemIndex(null)}
						onRemove={() => handleRemoveItem(rankedItem)}
					/>
				))}
			</List>
			{/* nothing to order when the list emptied out */}
			{rankedItems.length === 0 && <EmptyText>{labels.emptyText}</EmptyText>}
			{addableItems.length > 0 && (
				<AddPicker
					label={labels.addLabel}
					addableItems={addableItems}
					onEndReached={onLoadMoreCandidates}
					onAdd={(addedItem) => setRankedItems((currentOrder) => [...currentOrder, addedItem])}
				/>
			)}
			<Footer isSaving={isSaving} onCancel={onClose} onSave={() => void handleSave()} />
		</Frame>
	)
}

// whose profile's featured items the dialog orders, what it ranks, the page's own item, and what a save, a failure, and a close
// do
type ProfileRankDialogProps = {
	userId: string
	rankedNoun: RankedNoun
	// the page's own item, absent on the profile page, which offers every item alike
	pageItem?: RankedItem
	// the profile, if the page already holds it
	profile?: ProfileResponse
	// a save, whether the api applied every move or rejected one
	onSaveSettled?: () => Promise<void>
	// rows that did not load, or a move the api rejected
	onError: () => void
	onClose: () => void
	elements: RankDialogElements
}

/**
 * The rank dialog of a person's own featured profile items, opened from their profile page or from the page of one of
 * their topics, podcast episodes, or Topic Posts. It loads the featured items first, then offers the page's item a
 * place among them. The picker loads more topics or Topic Posts as it scrolls.
 */
export function ProfileRankDialog({
	userId,
	rankedNoun,
	pageItem,
	profile,
	onSaveSettled,
	onError,
	onClose,
	elements,
}: ProfileRankDialogProps) {
	const { profileRankItems, isLoadFailed, loadMoreChoices, reloadChoices } = useProfileRankItems({
		userId,
		rankedNoun,
		profile,
	})

	// the handlers a failed load calls, which a new render replaces without calling them again
	const handlersRef = useRef({ onError, onClose })
	handlersRef.current = { onError, onClose }

	// rows that do not load close the dialog
	useEffect(() => {
		if (isLoadFailed) {
			handlersRef.current.onError()
			handlersRef.current.onClose()
		}
	}, [isLoadFailed])
	if (!profileRankItems) {
		return null
	}

	// Allow a new item after the owner removes a featured item from a full profile.
	const { featuredItems, candidateItems, limit } = profileRankItems
	const isPageItemFeatured = featuredItems.some((featuredItem) => featuredItem.id === pageItem?.id)
	const hasPageItem = isPageItemFeatured || limit === undefined || featuredItems.length < limit

	// send the moves, and report a rejected one, which keeps the dialog open. the choices load again either way
	const handleSave = async (featuredOrderMoves: FeaturedOrderMove[]): Promise<void> => {
		try {
			await sendProfileOrderMoves(rankedNoun, featuredOrderMoves)
		} catch (error) {
			onError()
			throw error
		} finally {
			reloadChoices()
			await onSaveSettled?.()
		}
	}
	return (
		<RankDialog
			labels={toProfileRankDialogLabels(rankedNoun)}
			featuredItems={featuredItems}
			candidateItems={candidateItems}
			onLoadMoreCandidates={loadMoreChoices}
			limit={limit}
			pageItem={hasPageItem ? pageItem : undefined}
			isPageItemFeatured={isPageItemFeatured}
			onSave={handleSave}
			onClose={onClose}
			elements={elements}
		/>
	)
}

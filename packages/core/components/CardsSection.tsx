import { CARDS_PAGE_SIZE } from "@carlnotes/contracts/cardPages"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { ComponentType, ReactNode } from "react"
import { type PageSelection, usePagination } from "../hooks/usePagination"
import { type ServerCardPages, useServerPagedCards } from "../hooks/useServerPagedCards"
import type { CardSection } from "../lib/cardSections"

// the platform elements of a card section: the collapsible section with its title, its count, the control a section
// may have above its cards, and where its page buttons go, then the cards' grid, one card's cell, and the page buttons.
// a cell off the page shown stays in the web's html and is left out of the app
export type CardsSectionElements = {
	Section: ComponentType<{
		value: string
		title: string
		// no count for a section that holds nothing
		countLabel: string
		// how many cards the section holds, which decides where a wide screen puts the count
		cardCount: number
		// the control or card a section may have above its cards
		action?: ReactNode
		// the page buttons, left out for a section of one page
		pageButtons?: ReactNode
		children: ReactNode
	}>
	Grid: ComponentType<{ children: ReactNode }>
	Cell: ComponentType<{ isOnPage: boolean; children: ReactNode }>
	// a section the server pages names its page in the web's url under its page search key, so the web draws each
	// page button as a link to its page, and reads a page ahead once a reader points at its page button
	Pagination: ComponentType<{
		label: string
		pageNumber: number
		pageCount: number
		onOpenPage: (pageNumber: number) => void
		onReadAheadPage?: (pageNumber: number) => void
		pageSearchKey?: string
	}>
}

// a section, its cards, the control or card above them, and how each card is drawn
type PagedCardsSectionProps<Row> = {
	section: CardSection<Row>
	rows: Row[]
	action?: ReactNode
	renderCard: (row: Row, visibleIndex: number | null) => ReactNode
	// hides the section and keeps it mounted, so its page and its read-ahead pages stay
	isHidden?: boolean
	elements: CardsSectionElements
}

// a section whose page is chosen outside it. the rows are every row, or the one page the server read
type CardsSectionProps<Row> = PagedCardsSectionProps<Row> & {
	rowCount: number
	pagination: PageSelection
	isPagedOnServer?: boolean
}

/**
 * Shows a section of cards under its title and count, six to a page, with every card it holds, hidden while it has
 * none. The page is chosen outside the section.
 */
function CardsSection<Row>({
	section,
	rows,
	rowCount,
	pagination,
	isPagedOnServer = false,
	action,
	renderCard,
	isHidden = false,
	elements,
}: CardsSectionProps<Row>) {
	// the section's elements, and the read ahead of a section the server pages
	const { Section, Grid, Cell, Pagination } = elements
	const { readAheadPage } = pagination
	if (rowCount === 0 || isHidden) {
		return null
	}

	// the index range of the page shown. a section the server pages holds that page's rows alone
	const pageStartIndex = pagination.page * CARDS_PAGE_SIZE
	const isOnPage = (index: number): boolean =>
		isPagedOnServer || (index >= pageStartIndex && index < pageStartIndex + CARDS_PAGE_SIZE)
	return (
		<Section
			value={section.value}
			title={section.title}
			countLabel={toCountLabel(rowCount, section.noun)}
			cardCount={rowCount}
			action={action}
			pageButtons={
				pagination.pageCount > 1 && (
					<Pagination
						label={`${section.title} pages`}
						pageNumber={pagination.page + 1}
						pageCount={pagination.pageCount}
						onOpenPage={(pageNumber) => pagination.setPage(pageNumber - 1)}
						onReadAheadPage={readAheadPage && ((pageNumber) => readAheadPage(pageNumber - 1))}
						pageSearchKey={isPagedOnServer ? section.pageSearchKey : undefined}
					/>
				)
			}
		>
			<Grid>
				{rows.map((row, index) => (
					<Cell key={section.toRowKey(row)} isOnPage={isOnPage(index)}>
						{renderCard(row, isOnPage(index) ? (isPagedOnServer ? index : index - pageStartIndex) : null)}
					</Cell>
				))}
			</Grid>
		</Section>
	)
}

/**
 * Shows a section of cards six to a page. A section the server pages shows the page its page read holds first and
 * reads a page ahead once a reader points at its page button. Any other section pages through all of its rows by
 * itself.
 */
export function PagedCardsSection<Row>({
	serverPages,
	...cardsSectionProps
}: PagedCardsSectionProps<Row> & { serverPages?: ServerCardPages<Row> }) {
	return serverPages ? (
		<ServerPagedCardsSection {...cardsSectionProps} {...serverPages} />
	) : (
		<ClientPagedCardsSection {...cardsSectionProps} />
	)
}

// a section the server pages: the rows of the page shown, and how many rows the whole section holds
function ServerPagedCardsSection<Row>({
	section,
	queryKey,
	loadedPage,
	fetchPage,
	action,
	renderCard,
	isHidden,
	elements,
}: Omit<PagedCardsSectionProps<Row>, "rows"> & ServerCardPages<Row>) {
	const { pageRows, pagination } = useServerPagedCards({
		queryKey: [section.value, ...queryKey],
		loadedPage,
		fetchPage,
	})
	return (
		<CardsSection
			section={section}
			rows={pageRows}
			rowCount={loadedPage.totalCount}
			pagination={pagination}
			isPagedOnServer
			action={action}
			renderCard={renderCard}
			isHidden={isHidden}
			elements={elements}
		/>
	)
}

// a section that pages through all of its rows by itself
function ClientPagedCardsSection<Row>({
	section,
	rows,
	action,
	renderCard,
	isHidden,
	elements,
}: PagedCardsSectionProps<Row>) {
	const { pagination } = usePagination(rows, CARDS_PAGE_SIZE)
	return (
		<CardsSection
			section={section}
			rows={rows}
			rowCount={rows.length}
			pagination={pagination}
			action={action}
			renderCard={renderCard}
			isHidden={isHidden}
			elements={elements}
		/>
	)
}

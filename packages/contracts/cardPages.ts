// the pages of a card section that the server pages: the page size, the query that asks for pages, the query of one
// later page and its schema, and where a page sits in the whole list
import { z } from "zod"

// how many cards one page of a card section holds, and the last page a request may ask for
export const CARDS_PAGE_SIZE = 6
export const CARDS_PAGE_MAX = 10_000

// how many scans one page of a topic's scan history holds
export const TOPIC_SCANS_PAGE_SIZE = 50

// how many rows one page of a profile's or a team's topic table holds
export const TOPIC_TABLE_PAGE_SIZE = 50

// one zero-based page of a card section
const cardsPageNumber = z.coerce.number().int().min(0).max(CARDS_PAGE_MAX)

// the query that asks for one page of a card section, zero-based
export const cardsPageQuery = z.object({ page: cardsPageNumber })

// the query flag of a page read: with it the home's read pages the week's new sections, and the topic page's read
// leaves an owner's invite list for a read of its own. a profile's and a team's read ignore it. then the zero-based
// page of one list a read pages
export const pagedQuery = z.object({ paged: z.literal("1").optional() })
export const optionalCardsPageNumber = cardsPageNumber.optional()

// which page of a list a payload holds, zero-based, and how many rows the whole list holds
export const cardsPagePosition = z.object({
	page: z.number().int().nonnegative(),
	totalCount: z.number().int().nonnegative(),
})

export type CardsPagePosition = z.infer<typeof cardsPagePosition>

// one page of a list that holds its rows under the list key, and how many rows the whole list holds
export type CardsListPage<ListKey extends string, Row> = Record<ListKey, Row[]> & { totalCount: number }

// the fields of one page of a list whose rows match the row schema: the rows under the list key, and the total
type CardsListPageShape<ListKey extends string, RowSchema extends z.ZodType> = Record<
	ListKey,
	z.ZodArray<RowSchema>
> & { totalCount: z.ZodNumber }

/**
 * Returns the schema of one page of a list: its rows under the list key, and how many rows the whole list holds.
 */
export function toCardsListPage<ListKey extends string, RowSchema extends z.ZodType>(
	listKey: ListKey,
	rowSchema: RowSchema,
): z.ZodObject<CardsListPageShape<ListKey, RowSchema>> {
	const listPageShape = { [listKey]: z.array(rowSchema), totalCount: z.number().int().nonnegative() }
	return z.object(listPageShape as CardsListPageShape<ListKey, RowSchema>)
}

// the zero-based page asked for, how many rows the whole list holds, and how many rows one page holds
type ShownPageIndexOptions = { page: number; totalCount: number; pageSize: number }

/**
 * Returns the zero-based page to show of a list that holds a total of rows: the page asked for, or the list's last page
 * if the page is past the end. An empty list shows page zero.
 */
export function toShownPageIndex({ page, totalCount, pageSize }: ShownPageIndexOptions): number {
	return Math.min(page, Math.max(0, Math.ceil(totalCount / pageSize) - 1))
}

/**
 * Returns one page of a whole list with where it sits. A page past the list's end is its last page.
 */
export function toCardsPage<Row>(rows: Row[], page: number): { rows: Row[]; position: CardsPagePosition } {
	// the page, kept inside the pages the list holds
	const shownPage = toShownPageIndex({ page, totalCount: rows.length, pageSize: CARDS_PAGE_SIZE })
	return {
		rows: rows.slice(shownPage * CARDS_PAGE_SIZE, (shownPage + 1) * CARDS_PAGE_SIZE),
		position: { page: shownPage, totalCount: rows.length },
	}
}

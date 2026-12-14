// card page tests: a page past the list's end shows the last page, and an empty list shows page zero

import { expect, test } from "bun:test"
import { toCardsPage, toShownPageIndex } from "./cardPages"

test("a page inside the list is shown as asked, and a page past the end shows the last page", () => {
	expect(toShownPageIndex({ page: 1, totalCount: 13, pageSize: 6 })).toBe(1)
	expect(toShownPageIndex({ page: 9, totalCount: 13, pageSize: 6 })).toBe(2)
	expect(toShownPageIndex({ page: 3, totalCount: 0, pageSize: 6 })).toBe(0)
})

test("a whole list's page past the end returns the last page's cards", () => {
	expect(toCardsPage([1, 2, 3, 4, 5, 6, 7], 4)).toEqual({ rows: [7], position: { page: 1, totalCount: 7 } })
})

import { expect, test } from "bun:test"
import { toViewDateLabel } from "./scanCalendarCopy"

test("the date over the view is long at desktop width and m/d/yy on a phone, each with the zone", () => {
	const date = new Date(2026, 11, 11, 9)
	expect(toViewDateLabel(date, "Pacific Time", false)).toBe("Friday, December 11, 2026\u00a0· Pacific\u00a0Time")
	expect(toViewDateLabel(date, "Pacific Time", true)).toBe("12/11/26\u00a0· Pacific\u00a0Time")
})

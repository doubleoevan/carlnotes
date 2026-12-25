// device time zone tests: Intl's time zone first, the app's read if Intl names none, and UTC if nothing names a time
// zone
import { afterEach, expect, spyOn, test } from "bun:test"
import { configureDeviceTimeZone, toDeviceTimeZone } from "./deviceTimeZone"

// the real Intl and no app read after each test
afterEach(() => {
	configureDeviceTimeZone({ readTimeZone: () => null })
})

// the real formatter, which the time zone check still builds with a time zone named
const IntlDateTimeFormat = Intl.DateTimeFormat

// stub the time zone that a formatter built with no options resolves to, for one test
function stubIntlTimeZone(timeZone: string | undefined): void {
	const resolvedOptions = new IntlDateTimeFormat().resolvedOptions()

	// a formatter built with arguments stays real, so the time zone check still refuses a time zone it does not know
	spyOn(Intl, "DateTimeFormat").mockImplementation(((
		...formatArguments: ConstructorParameters<typeof IntlDateTimeFormat>
	) =>
		formatArguments.length > 0
			? new IntlDateTimeFormat(...formatArguments)
			: { resolvedOptions: () => ({ ...resolvedOptions, timeZone }) }) as unknown as typeof IntlDateTimeFormat)
}

test("the device zone is Intl's, then the app's read, then UTC", () => {
	// Intl's time zone wins over the app's read
	configureDeviceTimeZone({ readTimeZone: () => "America/New_York" })
	stubIntlTimeZone("America/Los_Angeles")
	expect(toDeviceTimeZone()).toBe("America/Los_Angeles")

	// a device whose Intl names no time zone uses the app's read
	stubIntlTimeZone(undefined)
	expect(toDeviceTimeZone()).toBe("America/New_York")

	// a read that names no IANA time zone falls to UTC
	configureDeviceTimeZone({ readTimeZone: () => "Pacific" })
	expect(toDeviceTimeZone()).toBe("UTC")
	;(Intl.DateTimeFormat as unknown as { mockRestore: () => void }).mockRestore()
})

import { expect, test } from "bun:test"
import { useQuery } from "@tanstack/react-query"
import { act } from "react"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"
import { useHomeSessionKey } from "./useHomeSessionKey"

test("a cookie read survives session resolution and a late response cannot cross accounts or sign-out", async () => {
	const first = Promise.withResolvers<string>()
	let reads = 0
	const readHome = (isSignedIn: boolean, user: string | null) => {
		const key = useHomeSessionKey(isSignedIn, user)
		return useQuery({
			queryKey: ["home", key],
			queryFn: () => (++reads === 1 ? first.promise : Promise.resolve(user ?? "visitor")),
			staleTime: Infinity,
		})
	}
	const harness = await renderTestHook(() => readHome(true, null))
	try {
		await waitForHook(() => reads === 1)
		await harness.render(() => readHome(true, "first"))
		expect(reads).toBe(1)

		// The old request arrives only after a second account's own home is visible.
		await harness.render(() => readHome(true, "second"))
		await waitForHook(() => harness.read().data === "second")
		await act(async () => first.resolve("private data from first account"))
		expect(harness.read().data).toBe("second")
		await harness.render(() => readHome(false, null))
		await waitForHook(() => harness.read().data === "visitor")
		expect(reads).toBe(3)
	} finally {
		await harness.close()
	}
})

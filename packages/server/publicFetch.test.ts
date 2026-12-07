// public-fetch tests: the address checks, the host rejection check, the redirect-hop pinning, and the vetted-address
// connection
import { expect, mock, test } from "bun:test"
import * as dnsPromises from "node:dns/promises"
import {
	FetchStatusError,
	fetchPublicUrl,
	isHostRejection,
	isInternalAddress,
	OversizedBodyError,
	toFetchableUrl,
} from "./publicFetch"

// the address check that stops a user-supplied url reaching our own network: internal ranges rejected, public ones allowed
test("isInternalAddress rejects loopback, private, link-local, cgnat, and their ipv6 forms", () => {
	for (const internal of [
		"127.0.0.1",
		"10.1.2.3",
		"192.168.0.1",
		"172.16.0.1",
		"169.254.169.254",
		"100.64.0.1",
		"0.0.0.0",
		"::1",
		"::ffff:127.0.0.1",
		"::ffff:7f00:1",
		"::ffff:a9fe:a9fe",
		"::ffff:a00:1",
		"0:0:0:0:0:ffff:7f00:1",
		"0::ffff:7f00:1",
		"0:0:0:0:0:ffff:127.0.0.1",
		"0000:0000:0000:0000:0000:ffff:a9fe:a9fe",
		"0:0:0:0:0:0:0:1",
		"::FFFF:C0A8:101",
		"fd00::1",
		"fe80::1",
	]) {
		expect(isInternalAddress(internal)).toBe(true)
	}
})

test("isInternalAddress allows public addresses", () => {
	for (const external of ["93.184.216.34", "8.8.8.8", "172.15.0.1", "172.32.0.1", "1.1.1.1", "2606:4700:4700::1111"]) {
		expect(isInternalAddress(external)).toBe(false)
	}
})

// a Source or attachment url is owner-supplied, so the guard is what stops a Topic from reaching an internal address
test("toFetchableUrl rejects an internal url", () => {
	// a public https url passes through as a parsed target
	expect(toFetchableUrl("https://example.com/feed.xml").hostname).toBe("example.com")

	// a scheme that is not http(s) reaches the filesystem or inline data, so it never gets fetched
	expect(() => toFetchableUrl("file:///etc/passwd")).toThrow(/http/)
	expect(() => toFetchableUrl("not a url")).toThrow(/malformed/)

	// loopback, link-local (the cloud metadata address), and the private ranges are all rejected
	for (const url of [
		"http://localhost/admin",
		"http://127.0.0.1/admin",
		"http://169.254.169.254/latest/meta-data/",
		"http://10.0.0.5/",
		"http://192.168.1.1/",
		"http://172.16.0.1/",
		"http://db.internal/",
	]) {
		expect(() => toFetchableUrl(url)).toThrow(/is an internal address/)
	}
})

// a rejected status and an oversized body come from the host, and neither is a fault in this code
test("isHostRejection separates the host rejecting the request from a fault in this code", () => {
	expect(isHostRejection(new FetchStatusError("https://a.test/feed", 404))).toBe(true)
	expect(isHostRejection(new FetchStatusError("https://a.test/feed", 429))).toBe(true)
	expect(isHostRejection(new OversizedBodyError("https://a.test/feed", 5_000_000))).toBe(true)

	// a 5xx is the host failing, and can be a request this code sent wrong
	expect(isHostRejection(new FetchStatusError("https://a.test/feed", 500))).toBe(false)
	expect(isHostRejection(new FetchStatusError("https://a.test/feed", 503))).toBe(false)

	// anything else reached this code without the host saying no
	expect(isHostRejection(new TypeError("undefined is not a function"))).toBe(false)
	expect(isHostRejection(new Error("fetch failed"))).toBe(false)
	expect(isHostRejection("not an error at all")).toBe(false)
	expect(isHostRejection(undefined)).toBe(false)
})

// stand in for dns so the .example hosts resolve here: one to a fixed public address, one to nothing.
// every other host keeps the real resolver, so the mock cannot leak into other tests
mock.module("node:dns/promises", () => ({
	...dnsPromises,
	lookup: (host: string, options: { all: true }) => {
		if (host === "unresolved.example") {
			return Promise.resolve([])
		}
		return host.endsWith(".example")
			? Promise.resolve([{ address: "93.184.216.34", family: 4 }])
			: dnsPromises.lookup(host, options)
	},
}))

// a redirect that points inward is never fetched. fetch alone would follow it unchecked
test("fetchPublicUrl checks every redirect hop and connects to the vetted address", async () => {
	// stand in for the network so the test never leaves the machine. each path responds the way the case under test needs
	const originalFetch = globalThis.fetch
	const requestedUrls: string[] = []
	const hostHeaders: string[] = []
	const tlsServerNames: string[] = []

	// record each request's url, Host header, and tls server name
	globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = new URL(input.toString())
		requestedUrls.push(url.toString())
		hostHeaders.push(new Headers(init?.headers).get("host") ?? "")
		tlsServerNames.push((init as { tls?: { serverName?: string } } | undefined)?.tls?.serverName ?? "")
		// one path bounces to an internal address, one moves to another public page, and anything else is the landing page
		if (url.pathname === "/bounce") {
			return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } })
		}
		if (url.pathname === "/moved") {
			return new Response(null, { status: 301, headers: { location: "https://public.example/landed" } })
		}
		return new Response("public body")
	}) as typeof fetch

	try {
		// a page that redirects inward throws an error, and the internal address is never requested
		await expect(fetchPublicUrl("https://public.example/bounce")).rejects.toThrow(/is an internal address/)
		expect(requestedUrls).not.toContain("http://169.254.169.254/latest/meta-data")

		// a redirect to another public page is still followed, connecting to the resolved address with the site in the Host
		// header and as the tls server name, so a server that needs the name to pick its certificate still gets it
		const response = await fetchPublicUrl("https://public.example/moved")
		expect(await response.text()).toBe("public body")
		expect(requestedUrls).toContain("https://93.184.216.34/landed")
		expect(hostHeaders.every((host) => host === "public.example")).toBe(true)
		expect(tlsServerNames.every((serverName) => serverName === "public.example")).toBe(true)

		// a host the resolver cannot answer for is never fetched
		await expect(fetchPublicUrl("https://unresolved.example/page")).rejects.toThrow(/did not resolve/)
		expect(requestedUrls).not.toContain("https://unresolved.example/page")
	} finally {
		globalThis.fetch = originalFetch
	}
})

// a caller that follows redirects itself, to choose each hop's headers, gets the redirect and no next hop is sent
test("fetchPublicUrl with manual redirects returns the redirect and follows no hop", async () => {
	// stand in for the network with one page that moves and record each request's url
	const originalFetch = globalThis.fetch
	const requestedUrls: string[] = []
	globalThis.fetch = (async (input: string | URL | Request) => {
		requestedUrls.push(input.toString())
		return new Response(null, { status: 302, headers: { location: "https://public.example/landed" } })
	}) as typeof fetch

	try {
		// the redirect is the response, and its location is never requested
		const response = await fetchPublicUrl("https://public.example/moved", { redirect: "manual" })
		expect(response.status).toBe(302)
		expect(response.headers.get("location")).toBe("https://public.example/landed")
		expect(requestedUrls).toEqual(["https://93.184.216.34/moved"])
	} finally {
		globalThis.fetch = originalFetch
	}
})

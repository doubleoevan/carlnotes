import { type Card, type Label, label } from "./labelCards"

// only these fields may leave the Mac
function visible(
	{ id, answer, source }: Card,
	choice: Label | undefined,
): Pick<Card, "id" | "answer" | "source"> & Partial<Pick<Label, "choice" | "note">> {
	return { id, answer, source, choice: choice?.choice, note: choice?.note }
}

export function reviewHandler(
	cards: Card[],
	answers: Label[],
	origin: string,
	path: string,
	assets: Record<string, string>,
	save: (rows: Label[]) => void,
): (request: Request) => Promise<Response> {
	// treat each card as one vote, including after a correction
	const latest = new Map(answers.map((row) => [row.id, row]))
	const ids = new Set(cards.map((row) => row.id))
	if (ids.size !== cards.length || answers.some((a) => !ids.has(a.id))) {
		throw Error("Invalid saved review")
	}
	const headers = {
		"Cache-Control": "no-store",
		"Content-Security-Policy":
			"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
		"Referrer-Policy": "no-referrer",
		"X-Content-Type-Options": "nosniff",
	}
	const reject = (status = 404): Response => new Response(null, { status, headers })
	async function submit(request: Request): Promise<Response> {
		if (request.headers.get("origin") !== origin || request.headers.get("content-type") !== "application/json") {
			return reject(403)
		}
		// validate the choice and bound any optional note
		const payload = await request.json().catch(() => null)
		const parsed = label.safeParse(payload)
		if (!parsed.success || !ids.has(parsed.data.id)) {
			return reject(400)
		}
		// serialize each small atomic replacement before acknowledging it
		const next = new Map(latest).set(parsed.data.id, parsed.data)
		try {
			save([...next.values()])
		} catch {
			return reject(503)
		}
		// publish the saved answer to the next read
		latest.set(parsed.data.id, parsed.data)
		return new Response(null, { status: 204, headers })
	}
	// resume at the first unanswered card
	function currentCard(url: URL): Response {
		const open = cards.findIndex((c) => !latest.has(c.id))
		const index = url.searchParams.has("index") ? Number(url.searchParams.get("index")) : open < 0 ? cards.length : open
		if (!Number.isInteger(index) || index < 0 || index > cards.length) {
			return reject(400)
		}
		// expose only the requested answer and the owner's choice
		const current = cards[index]
		return Response.json(
			{
				total: cards.length,
				answered: latest.size,
				index,
				card: current ? visible(current, latest.get(current.id)) : null,
			},
			{ headers },
		)
	}
	const types: Record<string, string> = { "/": "text/html", "/review.js": "text/javascript", "/review.css": "text/css" }
	return async (request: Request) => {
		// keep every error response empty, including malformed labels and disk errors
		const url = new URL(request.url)
		if (!sameOrigin(url, request, origin)) {
			return reject(403)
		}
		const suffix = url.pathname.slice(path.length)
		if (!url.pathname.startsWith(path)) {
			return reject()
		}
		// serve only the three fixed assets
		if (request.method === "GET" && Object.hasOwn(types, suffix)) {
			const type = types[suffix]
			return new Response(assets[suffix], { headers: { ...headers, "Content-Type": `${type}; charset=utf-8` } })
		}
		if (suffix !== "/card") {
			return reject()
		}
		// accept only same-origin submissions
		if (request.method === "POST") {
			return submit(request)
		}
		return request.method === "GET" ? currentCard(url) : reject(405)
	}
}

function sameOrigin(url: URL, request: Request, origin: string): boolean {
	const supplied = request.headers.get("origin")
	return url.origin === origin && (supplied === null || supplied === origin)
}

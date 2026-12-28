import { networkInterfaces } from "node:os"
import { privatePath } from "../evalPrivate"
import { type Card, compare, type Label, label, readReviewCard, savePrivate } from "./labelCards"
import { reviewHandler } from "./reviewHandler"
import { localCertificate, newCode, pairPhone } from "./reviewPairing"

async function serve(cards: Card[], answers: Label[]): Promise<void> {
	// use a private LAN address and a fresh unguessable path on every restart
	const interfaces = networkInterfaces()
	const address = [
		...(interfaces.en0 ?? []),
		...Object.entries(interfaces)
			.filter(([name]) => /^en\d+$|^eth\d+$/.test(name))
			.flatMap(([, rows]) => rows ?? []),
	].find(
		(entry) => entry.family === "IPv4" && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address),
	)?.address
	if (!address) {
		throw Error("Connect to a local Wi-Fi network before starting the phone review")
	}
	const path = `/review/${crypto.randomUUID()}`
	const port = 3103
	const origin = `https://${address}:${port}`
	// compile just the Nightshift screen, with no external files, customer data or credentials
	const build = Bun.spawn(["bun", "run", "build:review"], {
		cwd: "apps/web",
		env: { PATH: Bun.env.PATH, HOME: Bun.env.HOME },
		stdout: "ignore",
		stderr: "inherit",
	})
	if ((await build.exited) !== 0) {
		throw Error("Review build failed")
	}
	const assets = {
		"/": '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Check Carl’s answers</title><link rel="stylesheet" href="./review.css"><main id="review"></main><script type="module" src="./review.js"></script></html>',
		"/review.js": await Bun.file("logs/review/review.js").text(),
		"/review.css": await Bun.file("logs/review/review.css").text(),
	}
	process.umask(0o077)
	const tls = localCertificate(address)
	const handle = reviewHandler(cards, answers, origin, path, assets, (rows) => savePrivate("answers.json", rows))
	const paired = pairPhone(handle, origin, path, newCode(), () => savePrivate("pair.json", {}))
	Bun.serve({
		tls,
		hostname: address,
		port,
		maxRequestBodySize: 4096,
		fetch(request, server) {
			return paired(request, server.requestIP(request)?.address ?? "")
		},
		error: () => new Response(null, { status: 500 }),
	})
	console.log("Open on this Wi-Fi network", `${origin + path}/`)
}
// keep database access and metered grading out of the restart path
async function review(): Promise<void> {
	const action = Bun.argv[2]
	if (action === "pair") {
		const { code } = await Bun.file(privatePath("pair.json")).json()
		console.log(code ?? "Already paired. Restart the server to pair another phone.")
		return
	}
	// separate the one-time setup from resuming the review
	if (action === "export") {
		return (await import("./labelExport")).exportAnswers()
	}
	if (action === "prepare") {
		return (await import("./prepareCards")).prepareCards()
	}
	// never query a database or load a model when resuming
	const saved = Bun.file(privatePath("cards.json"))
	if (!(await saved.exists())) {
		throw Error("Prepare the review once before opening it")
	}
	const cards: Card[] = (await saved.json()).map(readReviewCard)
	const file = Bun.file(privatePath("answers.json"))
	const answers = (await file.exists()) ? label.array().parse(await file.json()) : []
	// restart from saved answers without fetching new material
	if (action === "serve") {
		return serve(cards, answers)
	}
	if (action !== "compare") {
		throw Error("Use export, prepare, serve or compare")
	}
	// report both disagreement directions without percentages
	const { wronglyFailed, wronglyPassed, missing, unsure, disagreements } = compare(cards, answers)
	console.log("Good answers wrongly failed", wronglyFailed, "Bad answers wrongly passed", wronglyPassed)
	console.log("Unanswered", missing, "Not sure", unsure, "Unavailable", 30 - cards.length)
	for (const item of disagreements) {
		console.log("Card", item.index, item.error)
	}
}
await review()

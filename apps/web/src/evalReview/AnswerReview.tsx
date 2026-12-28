import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/primitives/button"
import { Card, CardBody } from "@/components/primitives/card"
import { Input } from "@/components/primitives/input"
import { Textarea } from "@/components/primitives/textarea"

type Choice = "yes" | "no" | "unsure"
type View = {
	total: number
	answered: number
	index: number
	card: null | { id: string; answer: string; source: string; choice?: Choice; note?: string }
}
export function AnswerReview() {
	const [pairing, setPairing] = useState(false)
	const [code, setCode] = useState("")
	const [view, setView] = useState<View>()
	const [note, setNote] = useState("")
	const [isAddingNote, setIsAddingNote] = useState(false)
	const [error, setError] = useState("")
	const [busy, setBusy] = useState(false)
	const load = useCallback(async (index?: number) => {
		setBusy(true)
		try {
			const response = await fetch(`./card${index === undefined ? "" : `?index=${index}`}`)
			if (response.status === 401) {
				setPairing(true)
				setView(undefined)
				return
			}
			if (!response.ok) {
				throw Error()
			}
			const page: View = await response.json()
			setView(page)
			setNote(page.card?.note ?? "")
			setIsAddingNote(page.card?.choice === "yes")
			setError("")
			window.scrollTo(0, 0)
		} catch {
			setError("Couldn’t load this card. Check your Wi-Fi and retry.")
		} finally {
			setBusy(false)
		}
	}, [])
	useEffect(() => {
		void load()
	}, [load])
	async function answer(choice: Choice) {
		if (busy || !view?.card) {
			return
		}
		setBusy(true)
		try {
			const response = await fetch("./card", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ id: view.card.id, choice, note: choice === "yes" ? note : undefined }),
			})
			if (!response.ok) {
				throw Error()
			}
			await load()
		} catch {
			setError("Your answer couldn’t be saved. Try that choice again.")
			setBusy(false)
		}
	}
	if (pairing) {
		return (
			<main className="mx-auto flex max-w-xl flex-col gap-4 p-4">
				<h1 className="text-xl font-bold">Check Carl’s answers</h1>
				<p>Enter the eight digits from your Mac to open these cards on this phone.</p>
				<form
					className="flex flex-col gap-2"
					onSubmit={async (event) => {
						event.preventDefault()
						setBusy(true)
						try {
							const response = await fetch("./pair", { method: "POST", headers: { "X-Review-Code": code } })
							if (!response.ok) {
								throw Error()
							}
							setCode("")
							setPairing(false)
							await load()
						} catch {
							setError("Couldn’t pair. Check the code on your Mac. After five tries, restart the review on your Mac.")
						} finally {
							setBusy(false)
						}
					}}
				>
					<label htmlFor="code">Pairing code</label>
					<Input
						id="code"
						inputMode="numeric"
						autoComplete="one-time-code"
						required
						pattern="[0-9]{8}"
						value={code}
						onChange={(event) => setCode(event.target.value)}
					/>
					<Button type="submit" disabled={busy}>
						Open review
					</Button>
					{error && <p role="alert">{error}</p>}
				</form>
			</main>
		)
	}
	const card = view?.card
	return (
		<div className="min-h-screen bg-background font-sans text-foreground">
			<div className="mx-auto flex max-w-xl flex-col gap-4 p-4">
				<header className="flex flex-col gap-2">
					<h1 className="text-xl font-bold">Check Carl’s answers</h1>
					{view && (
						<p className="text-sm text-muted-foreground" aria-live="polite">
							{card ? `Card ${view.index + 1} of ${view.total} · ` : ""}
							{view.answered} saved
						</p>
					)}
					{view?.index === 0 && (
						<p>
							Compare each answer with the source below it. Carl can use different words. Choose Yes if he adds a fact
							you can’t find in the source. It’s fine to be unsure.
						</p>
					)}
				</header>
				{error && (
					<div role="alert" className="flex flex-col gap-2">
						<p>{error}</p>
						<Button variant="outline" onClick={() => load()}>
							Reload saved answers
						</Button>
					</div>
				)}
				{!view && !error && <p>Loading…</p>}
				{card && (
					<>
						<Card>
							<CardBody className="gap-4">
								<section className="flex flex-col gap-2">
									<h2 className="font-bold">Carl’s answer</h2>
									<p className="whitespace-pre-wrap wrap-anywhere">{card.answer}</p>
								</section>
								<section className="flex flex-col gap-2 border-t border-separator pt-4">
									<h2 className="font-bold">Source</h2>
									<p className="whitespace-pre-wrap wrap-anywhere">{card.source}</p>
								</section>
							</CardBody>
						</Card>
						<fieldset className="flex flex-col gap-3" disabled={busy}>
							<legend className="mb-3 font-bold">Does Carl say anything that the source does not?</legend>
							<Button variant="outline" aria-pressed={card.choice === "no"} onClick={() => answer("no")}>
								No, it's all there
							</Button>
							<Button variant="outline" aria-pressed={isAddingNote} onClick={() => setIsAddingNote(true)}>
								Yes, he added something
							</Button>
							{isAddingNote && (
								<>
									<label htmlFor="detail">What did he add? (optional)</label>
									<Textarea
										id="detail"
										value={note}
										maxLength={280}
										onChange={(event) => setNote(event.target.value)}
									/>
									<Button onClick={() => answer("yes")}>Save Yes</Button>
								</>
							)}
							<Button variant="outline" aria-pressed={card.choice === "unsure"} onClick={() => answer("unsure")}>
								Not sure
							</Button>
						</fieldset>
					</>
				)}
				{view && !card && (
					<Card>
						<CardBody>
							<h2 className="font-bold">All available answers saved</h2>
							<p>You can close this page or go back to change an answer.</p>
						</CardBody>
					</Card>
				)}
				{view && view.index > 0 && (
					<Button disabled={busy} variant="ghost" onClick={() => load(view.index - 1)}>
						Previous card
					</Button>
				)}
			</div>
		</div>
	)
}

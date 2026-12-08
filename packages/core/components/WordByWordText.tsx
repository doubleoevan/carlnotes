import { type ComponentType, useEffect, useMemo, useState } from "react"

type WordByWordTextProps = {
	text: string
	wordIntervalMs?: number
	initialDelayMs?: number
	PendingText: ComponentType<{ children: string }>
}

/** Reveals a note one word at a time while its unread words reserve their space. */
export function WordByWordText(props: WordByWordTextProps) {
	return <Words key={props.text} {...props} />
}

function Words({ text, PendingText, wordIntervalMs = 55, initialDelayMs = 0 }: WordByWordTextProps) {
	// Retain the original spacing and punctuation at each word boundary.
	const ends = useMemo(() => Array.from(text.matchAll(/\S+\s*/gu), (word) => word.index + word[0].length), [text])
	const initialCount = initialDelayMs > 0 ? 0 : 1
	const [count, setCount] = useState(initialCount)
	useEffect(() => {
		if (ends.length <= initialCount) {
			return
		}
		// Only the opening pause differs from the regular interval between words.
		let next = initialCount
		function revealWord(): void {
			next += 1
			setCount(next)
			if (next < ends.length) {
				timer = setTimeout(revealWord, wordIntervalMs)
			}
		}
		let timer = setTimeout(revealWord, initialDelayMs || wordIntervalMs)
		return () => clearTimeout(timer)
	}, [ends, initialCount, initialDelayMs, wordIntervalMs])

	// A completed note is ordinary text, including an empty or whitespace-only note.
	if (count >= ends.length) {
		return text
	}
	const end = count === 0 ? 0 : ends[count - 1]
	return (
		<>
			{text.slice(0, end)}
			<PendingText>{text.slice(end)}</PendingText>
		</>
	)
}

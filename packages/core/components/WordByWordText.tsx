import { type ComponentType, useEffect, useMemo, useState } from "react"

type WordByWordTextProps = {
	text: string
	PendingText: ComponentType<{ children: string }>
}

/** Reveals a note one word at a time while its unread words reserve their space. */
export function WordByWordText(props: WordByWordTextProps) {
	return <Words key={props.text} {...props} />
}

function Words({ text, PendingText }: WordByWordTextProps) {
	// Retain the original spacing and punctuation at each word boundary.
	const ends = useMemo(() => Array.from(text.matchAll(/\S+\s*/gu), (word) => word.index + word[0].length), [text])
	const [count, setCount] = useState(1)
	useEffect(() => {
		if (ends.length <= 1) {
			return
		}
		// Clear the timer at the last word and whenever the reader leaves this note.
		let next = 1
		const timer = setInterval(() => {
			next += 1
			setCount(next)
			if (next === ends.length) {
				clearInterval(timer)
			}
		}, 55)
		return () => clearInterval(timer)
	}, [ends])

	// A completed note is ordinary text, including an empty or whitespace-only note.
	if (count >= ends.length) {
		return text
	}
	const end = ends[count - 1]
	return (
		<>
			{text.slice(0, end)}
			<PendingText>{text.slice(end)}</PendingText>
		</>
	)
}

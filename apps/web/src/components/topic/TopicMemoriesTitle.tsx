import type { JournalCopy } from "@carlnotes/contracts/journalCopy"

/** Scale the primary card glow down to the Notebook icon and leave the text sharp. */
export function TopicMemoriesTitle({ journalTitle, titleIcon }: Pick<JournalCopy, "journalTitle" | "titleIcon">) {
	return (
		<>
			{journalTitle}
			{titleIcon && (
				<>
					{" "}
					<span className="[text-shadow:0_0_8px_var(--primary)]">{titleIcon}</span>
				</>
			)}
		</>
	)
}

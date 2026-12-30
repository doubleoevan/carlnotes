import type { JournalCopy } from "@carlnotes/core/components/TopicMemoriesDialog"

/** Scale the primary card glow down to the Notebook icon and leave the text sharp. */
export function TopicMemoriesTitle({ title, titleIcon }: Pick<JournalCopy, "title" | "titleIcon">) {
	return (
		<>
			{title}
			{titleIcon && (
				<>
					{" "}
					<span className="[text-shadow:0_0_8px_var(--primary)]">{titleIcon}</span>
				</>
			)}
		</>
	)
}

// the texts of a Topic's Journal: its button, its title, its counts and its empty text.
// an Inspection calls its Journal a Binder, and a Skill calls it a Notebook

// the texts of one Journal. an Inspection's Journal also has a tab for the notes about the whole codebase
export type JournalCopy = {
	isInspectionJournal?: boolean
	isInspectionRunning?: boolean
	isEmptyTextRightAligned?: boolean
	buttonIcon: string
	buttonLabel: string
	journalTitle: string
	titleIcon?: string
	singularJournalTitle: string
	historyEntryName: string
	historyEntriesName: string
	topicMemoryName: string
	topicMemoriesName: string
	ratedTopicMemoryName?: string
	pagesLabel: string
	emptyJournalText: string
}

export const JOURNAL_COPY: JournalCopy = {
	buttonIcon: "📙",
	buttonLabel: "Journal",
	journalTitle: "Topic Takeaways 🧠",
	singularJournalTitle: "Topic Takeaway 🧠",
	historyEntryName: "entry",
	historyEntriesName: "entries",
	topicMemoryName: "takeaway",
	topicMemoriesName: "takeaways",
	pagesLabel: "Takeaways pages",
	emptyJournalText: "Carl hasn’t written any takeaways yet. Check back after a brew.",
}

export const NOTEBOOK_COPY: JournalCopy = {
	...JOURNAL_COPY,
	buttonLabel: "Notebook",
	journalTitle: "Release notes",
	titleIcon: "💻",
	singularJournalTitle: "Release note",
	historyEntryName: "update",
	historyEntriesName: "updates",
	topicMemoryName: "note",
	topicMemoriesName: "notes",
	ratedTopicMemoryName: "release note",
	pagesLabel: "Release notes pages",
	emptyJournalText: "No release notes yet. Check back after the next update.",
}

export const BINDER_COPY: JournalCopy = {
	...JOURNAL_COPY,
	buttonLabel: "Binder",
	isInspectionJournal: true,
	journalTitle: "Inspection checklist",
	singularJournalTitle: "Inspection checklist",
	topicMemoryName: "inspection note",
	topicMemoriesName: "inspection notes",
	pagesLabel: "Inspection notes pages",
	emptyJournalText: "Nothing yet.",
}

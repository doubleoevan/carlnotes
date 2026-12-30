// the classes a screen's sections and their loading states share

/**
 * A placeholder shape in a screen's loading state: the muted fill and a slight corner. The caller sets the size, and
 * the loading state's root pulses.
 */
export const SKELETON_SHAPE_CLASS = "rounded bg-muted-foreground/20"

/**
 * A raised card on a screen: the card fill, its border and corner, the raised shadow, and the padding inside. A caller
 * adds its own margins and gap.
 */
export const CARD_CLASS = "rounded-lg border border-border bg-card p-4 shadow-raised"

// space the Topic Post body and its loading card alike
export const TOPIC_POST_BODY_CARD_CLASS = `${CARD_CLASS} my-3`

/**
 * The card a section's content sits in, as the web's info card draws it: the separator border and the wider padding.
 */
export const INFO_CARD_CLASS = "rounded-lg border border-separator bg-card p-5 shadow-raised"

/**
 * A collapsible section's box, with the gap under it.
 */
export const COLLAPSIBLE_SECTION_CLASS = "mb-3"

/**
 * A collapsible section's title row: the caret, the title, and the count at the far right, at the touch target's
 * height.
 */
export const COLLAPSIBLE_SECTION_TITLE_ROW_CLASS = "min-h-12 flex-row items-center gap-2 py-2"

/**
 * The news card's heading row: its title at the left and its window picker at the right, which wraps under the title.
 */
export const NEWS_HEADING_ROW_CLASS =
	"flex-col items-start gap-x-3 gap-y-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"

/**
 * A screen's counts line under its last section: the counts centered and spaced apart, wrapping onto a second line, at
 * one line's height while it is empty.
 */
export const COUNTS_LINE_CLASS = "mx-4 mt-8 min-h-5 flex-row flex-wrap items-center justify-center gap-x-8 gap-y-2"

// Reserve the full target inside each link when a wrapping row clips hit slop.
export const STANDALONE_LEGAL_LINK_CLASS = "min-h-12 min-w-12 items-center justify-center"

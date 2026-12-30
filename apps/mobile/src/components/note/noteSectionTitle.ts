import { toTopicNotesTitle } from "@carlnotes/core/lib/inspectionTopicPage"
import { createContext } from "react"

// Use the page heading for each unread alert, including alerts in the nested notes table.
export const NoteSectionTitleContext = createContext(toTopicNotesTitle(null))

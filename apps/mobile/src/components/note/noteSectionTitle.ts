import { TOPIC_KIND_DEFINITIONS } from "@carlnotes/contracts/topicKinds"
import { createContext } from "react"

// Use the page heading for each unread alert, including alerts in the nested notes table.
export const NoteSectionTitleContext = createContext(TOPIC_KIND_DEFINITIONS.topic.notesTitle)

// the team page's Add Topic control: the user's topics that are not on this team yet, ending in the
// row that starts a new one

import { sendAddTopicTeam } from "@carlnotes/client/teamClient"
import { ADD_TOPIC_LABELS, toAddTopicOptions } from "@carlnotes/core/lib/teamFields"
import { cn } from "@carlnotes/nightshift/classNames"
import { Plus } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/primitives/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/primitives/popover"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS, MENU_OPTION_CLASS } from "@/lib/styleClasses"

/**
 * Add a topic to the team: attach one the user already has, or open the modal that makes a new one.
 */
export function AddTopicButton({
	teamId,
	addableTopics,
	onTopicAdded,
	onNewTopic,
}: {
	teamId: string
	// the user's topics that this team does not hold yet
	addableTopics: { id: string; name: string }[]
	onTopicAdded: () => void
	onNewTopic: () => void
}) {
	const [isOpen, setIsOpen] = useState(false)
	const [topicFilter, setTopicFilter] = useState("")

	// if no topics can be added the button opens the new modal
	const filteredTopics = toAddTopicOptions(addableTopics, topicFilter)
	if (!filteredTopics) {
		return (
			<Button className={HIGHLIGHTED_PAGE_BUTTON_CLASS} onClick={onNewTopic}>
				<Plus className="size-4" />
				{ADD_TOPIC_LABELS.title}
			</Button>
		)
	}

	// attach the selected topic, then refresh the section behind the menu
	async function handleAddTopic(topic: { id: string; name: string }): Promise<void> {
		setIsOpen(false)
		const rejection = await sendAddTopicTeam(teamId, topic.id)
		if (rejection) {
			toast.error(rejection)
			return
		}
		toast(`Added ${topic.name} to the team.`)
		onTopicAdded()
	}

	// launch the new topic modal from the topics menu
	function handleNewTopic(): void {
		setIsOpen(false)
		onNewTopic()
	}

	return (
		<Popover open={isOpen} onOpenChange={setIsOpen}>
			<PopoverTrigger asChild>
				<Button className={HIGHLIGHTED_PAGE_BUTTON_CLASS}>
					<Plus className="size-4" />
					{ADD_TOPIC_LABELS.title}
				</Button>
			</PopoverTrigger>
			<PopoverContent align="end" className="w-64" bodyClassName="p-1">
				{/* the topics filter and the filtered topics. the popover moves focus here when it opens */}
				<input
					// biome-ignore lint/a11y/noAutofocus: this field is why the panel opens
					autoFocus
					value={topicFilter}
					onChange={(event) => setTopicFilter(event.target.value)}
					placeholder={ADD_TOPIC_LABELS.placeholder}
					aria-label={ADD_TOPIC_LABELS.filter}
					className="placeholder:text-muted-foreground mb-1 w-full bg-transparent px-2 py-1.5 text-sm outline-none"
				/>
				<div className="max-h-56 overflow-y-auto">
					{filteredTopics.map((topic) => (
						<button
							key={topic.id}
							type="button"
							onClick={() => void handleAddTopic(topic)}
							className={MENU_OPTION_CLASS}
						>
							<span className="min-w-0 flex-1 truncate">{topic.name}</span>
						</button>
					))}
				</div>

				{filteredTopics.length === 0 && (
					<p className="text-muted-foreground px-2 py-2 text-sm">{ADD_TOPIC_LABELS.noMatches}</p>
				)}

				{/* the new-topic option closes the menu and opens the modal */}
				<button type="button" onClick={handleNewTopic} className={cn(MENU_OPTION_CLASS, "text-link")}>
					<Plus className="size-4 shrink-0" />
					{ADD_TOPIC_LABELS.newTopic}
				</button>
			</PopoverContent>
		</Popover>
	)
}

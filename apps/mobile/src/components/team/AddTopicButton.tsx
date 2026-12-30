import { sendAddTopicTeam } from "@carlnotes/client/teamClient"
import { ADD_TOPIC_LABELS, type TopicOption, toAddTopicOptions } from "@carlnotes/core/lib/teamFields"
import { Plus } from "lucide-react-native"
import { type ComponentRef, useRef, useState } from "react"
import { View } from "react-native"
import { toast } from "sonner-native"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { LoadFailedNotice } from "@/components/common/LoadFailedNotice"
import { Sheet } from "@/components/common/Sheet"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { SessionTextInput } from "@/components/session/SessionTextInput"
import { usePageMutation } from "@/hooks/usePageMutation"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS } from "@/pageButtonClasses"

/**
 * Offers existing topics before creating one, as the web team's Add Topic menu does.
 */
export function AddTopicButton({
	teamId,
	addableTopics,
	isPending,
	onRetry,
	onTopicAdded,
	onNewTopic,
}: {
	teamId: string
	addableTopics: TopicOption[] | undefined
	isPending: boolean
	onRetry: () => void
	onTopicAdded: () => void
	onNewTopic: () => void
}) {
	const addTopicButtonRef = useRef<ComponentRef<typeof View>>(null)
	const [isOpen, setIsOpen] = useState(false)
	const [topicFilter, setTopicFilter] = useState("")
	const addTopicMutation = usePageMutation(onTopicAdded)
	const filteredTopics = addableTopics && toAddTopicOptions(addableTopics, topicFilter)
	return (
		<>
			<Button
				ref={addTopicButtonRef}
				hasFullTouchTarget
				className={HIGHLIGHTED_PAGE_BUTTON_CLASS}
				accessibilityLabel={ADD_TOPIC_LABELS.title}
				disabled={isPending || addTopicMutation.isPending}
				accessibilityState={{ busy: isPending }}
				onPress={filteredTopics === null ? onNewTopic : () => setIsOpen(true)}
			>
				<Icon as={Plus} className="size-4" />
				<Text>{ADD_TOPIC_LABELS.title}</Text>
			</Button>
			{isOpen && (
				<Sheet triggerRef={addTopicButtonRef} title={ADD_TOPIC_LABELS.title} onClose={() => setIsOpen(false)}>
					<View className="gap-2">
						{filteredTopics && (
							<SessionTextInput
								autoFocus
								className="min-h-12"
								label={ADD_TOPIC_LABELS.filter}
								value={topicFilter}
								onChangeText={setTopicFilter}
								placeholder={ADD_TOPIC_LABELS.placeholder}
							/>
						)}
						{isPending && <CoffeeLoading isSmall />}
						{!isPending && !addableTopics && (
							<LoadFailedNotice
								message="Your topics didn't load."
								retryLabel="Retry loading topics"
								onRetry={onRetry}
							/>
						)}
						{filteredTopics?.map((topic) => (
							<Button
								key={topic.id}
								variant="ghost"
								hasFullTouchTarget
								className="justify-start"
								accessibilityLabel={`Add ${topic.name}`}
								disabled={addTopicMutation.isPending}
								onPress={() =>
									void addTopicMutation.run(async () => {
										const addTopicError = await sendAddTopicTeam(teamId, topic.id)
										if (addTopicError) {
											throw new Error(addTopicError)
										}
										setIsOpen(false)
										toast(`Added ${topic.name} to the team.`)
									})
								}
							>
								<Text className="text-left" numberOfLines={1}>
									{topic.name}
								</Text>
							</Button>
						))}
						{filteredTopics?.length === 0 && (
							<Text className="text-muted-foreground">{ADD_TOPIC_LABELS.noMatches}</Text>
						)}
						{addTopicMutation.error && <Text className="text-destructive">{addTopicMutation.error}</Text>}
						<Button
							variant="ghost"
							hasFullTouchTarget
							className="justify-start"
							accessibilityLabel={ADD_TOPIC_LABELS.newTopic}
							disabled={addTopicMutation.isPending}
							onPress={() => {
								setIsOpen(false)
								onNewTopic()
							}}
						>
							<Icon as={Plus} className="size-4 text-link" />
							<Text className="text-link">{ADD_TOPIC_LABELS.newTopic}</Text>
						</Button>
					</View>
				</Sheet>
			)}
		</>
	)
}

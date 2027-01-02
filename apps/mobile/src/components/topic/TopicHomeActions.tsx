import type { TopicFeedFilters } from "@carlnotes/core/hooks/useTopicFeedState"
import { useTopicTagChoices } from "@carlnotes/core/hooks/useTopicTagChoices"
import { router, useLocalSearchParams, usePathname } from "expo-router"
import { Check, Plus, X } from "lucide-react-native"
import { type ComponentRef, useEffect, useRef, useState } from "react"
import { View } from "react-native"
import { hasSession, mobileAuthClient } from "@/authClient"
import { Sheet } from "@/components/common/Sheet"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS } from "@/pageButtonClasses"
import { useOptionalTopicFeed } from "@/providers/TopicFeedProvider"
import { openSessionScreen } from "@/sessionReturnPath"
import { NewTopicDialog } from "./TopicEditorChoiceSheet"

/**
 * Matches Home's tags and New Topic row with working tag selection.
 */
export function TopicHomeActions({
	filters,
	knownTags: visibleTags,
}: {
	filters: TopicFeedFilters
	knownTags: string[]
}) {
	// keep tag selection in the shared feed filters
	const [isOpen, setIsOpen] = useState(false)
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	const { choices: knownTags, isLoading, retry } = useTopicTagChoices(isOpen, visibleTags)
	return (
		<View className="mx-4 mt-2 mb-1 flex-row flex-wrap items-center justify-between gap-2">
			<View className="flex-row items-center gap-1">
				<Text className="text-sm text-link">Tags:</Text>
				<Button
					ref={triggerRef}
					size="icon-sm"
					variant="secondary"
					className="rounded-full"
					accessibilityLabel="Add tag"
					onPress={() => setIsOpen(true)}
				>
					<Icon as={Plus} />
				</Button>
			</View>
			<NewTopicButton />
			{filters.tagFilters.length > 0 ? (
				<View className="w-full flex-row flex-wrap gap-1">
					{filters.tagFilters.map((tag) => (
						<Button
							key={tag}
							size="sm"
							variant="secondary"
							className="rounded-full"
							accessibilityLabel={`Remove tag ${tag}`}
							onPress={() => filters.setTagFilters((tags) => tags.filter((selectedTag) => selectedTag !== tag))}
						>
							<Text>{tag}</Text>
							<Icon as={X} className="size-3" />
						</Button>
					))}
				</View>
			) : null}
			{isOpen ? (
				<Sheet title="Tags" triggerRef={triggerRef} onClose={() => setIsOpen(false)}>
					{retry ? (
						<Button variant="ghost" accessibilityLabel="Retry loading tags" onPress={retry}>
							<Text>Retry loading tags</Text>
						</Button>
					) : null}
					{isLoading && knownTags.length === 0 ? (
						<Text className="py-3 text-sm text-muted-foreground">Loading tags…</Text>
					) : null}
					{!isLoading && !retry && knownTags.length === 0 ? (
						<Text className="py-3 text-sm text-muted-foreground">No tags yet.</Text>
					) : null}
					{knownTags.map((tag) => (
						<Button
							key={tag}
							variant="ghost"
							className="min-h-12 justify-start"
							accessibilityLabel={tag}
							accessibilityState={{ selected: filters.tagFilters.includes(tag) }}
							onPress={() =>
								filters.setTagFilters((tags) =>
									tags.includes(tag) ? tags.filter((selectedTag) => selectedTag !== tag) : [...tags, tag],
								)
							}
						>
							<Text className="flex-1 text-left">{tag}</Text>
							{filters.tagFilters.includes(tag) ? <Icon as={Check} /> : null}
						</Button>
					))}
				</Sheet>
			) : null}
		</View>
	)
}

/**
 * Opens the same New Topic choice from a page button or its action menu.
 */
export function NewTopicButton({ signupReturnPath }: { signupReturnPath?: string } = {}) {
	const { openNewTopicDialog, newTopicDialog } = useNewTopicDialog(signupReturnPath)
	return (
		<>
			<Button className={HIGHLIGHTED_PAGE_BUTTON_CLASS} accessibilityLabel="New Topic" onPress={openNewTopicDialog}>
				<Icon as={Plus} className="size-4" />
				<Text>New Topic</Text>
			</Button>
			{newTopicDialog}
		</>
	)
}

/**
 * Shares the New Topic choice, Topic creation, and feed refresh between native entry points.
 */
export function useNewTopicDialog(signupReturnPath?: string): {
	openNewTopicDialog: () => void
	newTopicDialog: React.ReactNode
} {
	const [isOpen, setIsOpen] = useState(false)
	const topicFeed = useOptionalTopicFeed()
	// a visitor is sent to sign-up with the web's new-topic prompt, and returns to this screen
	const pathname = usePathname()
	const { createTopic } = useLocalSearchParams<{ createTopic?: string }>()
	const { data: session } = mobileAuthClient.useSession()
	const hasConsumedCreateTopic = useRef(false)
	useEffect(() => {
		if (createTopic !== "1") {
			hasConsumedCreateTopic.current = false
			return
		}
		if (!signupReturnPath || !session || hasConsumedCreateTopic.current) {
			return
		}
		hasConsumedCreateTopic.current = true
		router.setParams({ createTopic: undefined })
		setIsOpen(true)
	}, [session, signupReturnPath, createTopic])
	return {
		openNewTopicDialog: () => {
			if (!hasSession()) {
				openSessionScreen({ screen: "/sign-up", returnPath: signupReturnPath ?? pathname, cta: "new-topic" })
				return
			}
			setIsOpen(true)
		},
		newTopicDialog: isOpen && (
			<NewTopicDialog
				onClose={() => setIsOpen(false)}
				onTopicSaved={async (topicId) => {
					await topicFeed?.reheat()
					router.push(`/topics/${topicId}`)
				}}
			/>
		),
	}
}

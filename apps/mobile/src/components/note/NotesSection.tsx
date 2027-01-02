import { authClient } from "@carlnotes/client/authClient"
import { fetchNotes } from "@carlnotes/client/noteClient"
import type { NotesResponse } from "@carlnotes/contracts/notes"
import { TOPIC_KIND_DEFINITIONS, toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { TablePageContext, useTablePage } from "@carlnotes/core/hooks/useTablePage"
import { toTopicNotesEmptyText } from "@carlnotes/core/lib/inspectionTopicPage"
import { toSectionCountLabel } from "@carlnotes/core/lib/labels"
import { fontFamilies } from "@carlnotes/nightshift/typography"
import { onlineManager, useQuery, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "expo-router"
import { Plus } from "lucide-react-native"
import { type ComponentRef, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { View } from "react-native"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Sheet } from "@/components/common/Sheet"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { TableCard } from "@/components/table/TableCard"
import { CollapsibleSection } from "@/components/topic/CollapsibleSection"
import { useNoteDraftSnapshot, useNoteDraftStore } from "@/noteDraftStorage"
import { openSessionScreen } from "@/sessionReturnPath"
import { CreateNote } from "./CreateNote"
import { NotesList } from "./NotesList"
import { PageNoteBadge } from "./NoteUnreadBadge"
import { NoteSectionTitleContext } from "./noteSectionTitle"

// the topic or the team whose notes the section lists, and where the count of the listed notes goes as it stands,
// for the screen's details line. the count is null until the notes load
type NotesSectionProps = ({ topic: TopicResponse } | { pageType: "topic" | "team"; pageId: string }) & {
	onNoteCountChange?: (noteCount: number | null) => void
}

// the section's title: a team's notes, or the notes of the Topic's kind
function toNotesSectionTitle(props: NotesSectionProps): string {
	if ("topic" in props) {
		return toTopicKindDefinition(props.topic).notesTitle
	}
	return props.pageType === "team" ? "Team notes" : TOPIC_KIND_DEFINITIONS.topic.notesTitle
}

/**
 * Lists Topic notes and recoverable drafts, opening the shared native reading and editing flow.
 */
export function NotesSection(props: NotesSectionProps) {
	const sectionTitle = toNotesSectionTitle(props)
	const page = "topic" in props ? { pageType: "topic" as const, pageId: props.topic.id } : props
	const path = `/${page.pageType === "topic" ? "topics" : "teams"}/${page.pageId}`
	// open the same action from the header button and the empty invitation. a visitor is sent to sign-up with the
	// web's note prompt and returns to this page
	const { data: session } = authClient().useSession()
	const [isAddingNote, setIsAddingNote] = useState(false)
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	const handleAddNote = (): void => {
		if (!session) {
			openSessionScreen({ screen: "/sign-up", returnPath: path, cta: "note" })
			return
		}
		setIsAddingNote(true)
	}

	// separate these transient reads from saved feed data
	const router = useRouter()
	const queryClient = useQueryClient()
	const store = useNoteDraftStore()
	const snapshot = useNoteDraftSnapshot(store?.accountId === session?.user.id ? store : null)
	const localDrafts = snapshot.notes.filter((entry) => entry.pageType === page.pageType && entry.pageId === page.pageId)
	const isOnline = useSyncExternalStore(
		onlineManager.subscribe.bind(onlineManager),
		onlineManager.isOnline.bind(onlineManager),
	)
	const { query: table, controls } = useTablePage(undefined, "updated")
	const query = useQuery({
		queryKey: ["mobile-notes", session?.user.id, page.pageType, page.pageId, table],
		// Retain the list and any open draft only within the same account and note collection.
		placeholderData: (previous, previousQuery) => {
			const key = previousQuery?.queryKey
			return key && key[1] === session?.user.id && key[2] === page.pageType && key[3] === page.pageId
				? previous
				: undefined
		},
		queryFn: async () => {
			if (!onlineManager.isOnline()) {
				throw new Error("notes unavailable offline")
			}
			const notes = await fetchNotes(page, { shouldThrowOnError: true, table })
			if (!notes) {
				throw new Error("notes unavailable")
			}
			return notes
		},
		gcTime: 0,
		networkMode: "always",
		retry: false,
	})
	// report how many notes the section lists
	const noteCount = query.data?.totalCount ?? query.data?.notes.length ?? null
	const { onNoteCountChange } = props
	useEffect(() => {
		onNoteCountChange?.(noteCount)
	}, [noteCount, onNoteCountChange])

	// a visitor sees the button too, as the web does, and it prompts for an account
	const canCreate = ((query.data?.creatableVisibilities.length ?? 0) > 0 && isOnline) || !session
	return (
		<NoteSectionTitleContext.Provider value={sectionTitle}>
			{/* a team's notes are its own, and a topic's are its tasting or inspection notes. both count at the far right of
			    their title */}
			<CollapsibleSection
				title={sectionTitle}
				countLabel={toSectionCountLabel(noteCount, "note")}
				hasClosedDivider={"topic" in props && props.topic.relatedTopics.length > 0}
				titleAside={
					<View className="flex-row items-center gap-2">
						<PageNoteBadge page={page} isOutline />
						{canCreate ? (
							<Button ref={triggerRef} accessibilityLabel="Add Note" onPress={handleAddNote} className="shrink-0">
								<Icon as={Plus} className="size-4" />
								<Text>Add Note</Text>
							</Button>
						) : null}
					</View>
				}
			>
				<TablePageContext.Provider
					value={noteCount === null ? null : { ...controls(noteCount), visibilityCounts: query.data?.visibilityCounts }}
				>
					<NotesSectionBody
						data={query.data}
						isPending={query.isPending}
						isError={query.isError}
						canCreate={canCreate}
						pageType={page.pageType}
						emptyText={"topic" in props ? toTopicNotesEmptyText(props.topic) : undefined}
						path={path}
						onRetry={() => void query.refetch()}
						onAdd={handleAddNote}
					/>
				</TablePageContext.Provider>
				{localDrafts.length > 0 && (
					<View className="mt-3 gap-2">
						<Text className="text-sm" style={{ fontFamily: fontFamilies.display.name }}>
							Local drafts
						</Text>
						{localDrafts.map((entry) => (
							<AnchorLink
								key={entry.note.id}
								href={`${path}/notes/${entry.note.id}`}
								accessibilityLabel={`Recover ${entry.note.name}, not saved`}
								className="min-h-12 justify-center"
							>
								<Text className="text-sm text-link">{entry.note.name} · Not saved</Text>
							</AnchorLink>
						))}
					</View>
				)}
			</CollapsibleSection>
			{/* both triggers use the same shared creation flow and preserve table pagination */}
			{isAddingNote && query.data ? (
				<Sheet title="New note" triggerRef={triggerRef} onClose={() => setIsAddingNote(false)}>
					{!isOnline && (
						<Text className="mb-3 text-sm text-muted-foreground">
							Reconnect to add this note. Your entries are still here.
						</Text>
					)}
					<CreateNote
						isDisabled={!isOnline}
						page={page}
						creatableVisibilities={query.data.creatableVisibilities}
						onCreated={(note) => {
							setIsAddingNote(false)
							void queryClient.invalidateQueries({
								queryKey: ["mobile-notes", session?.user.id, page.pageType, page.pageId],
							})
							router.push(`${path}/notes/${note.id}`)
						}}
					/>
				</Sheet>
			) : null}
		</NoteSectionTitleContext.Provider>
	)
}

// the loading line and the retry in the web's card until the notes arrive, then the shared list
function NotesSectionBody({
	data,
	isPending,
	isError,
	canCreate,
	pageType,
	emptyText,
	path,
	onRetry,
	onAdd,
}: {
	data?: NotesResponse
	isPending: boolean
	isError: boolean
	canCreate: boolean
	pageType: "topic" | "team"
	emptyText?: string
	path: string
	onRetry: () => void
	onAdd: () => void
}) {
	const sectionTitle = useContext(NoteSectionTitleContext)
	if (data) {
		return (
			<NotesList
				notesResponse={data}
				pageType={pageType}
				emptyText={emptyText}
				canCreate={canCreate}
				path={path}
				onAdd={onAdd}
			/>
		)
	}
	return (
		<TableCard className="p-4">
			{isPending && <CoffeeLoading label={`Loading your ${sectionTitle}`} />}
			{isError && (
				<Button variant="link" accessibilityLabel={`Retry ${sectionTitle}`} onPress={onRetry}>
					<Text>Try again</Text>
				</Button>
			)}
		</TableCard>
	)
}

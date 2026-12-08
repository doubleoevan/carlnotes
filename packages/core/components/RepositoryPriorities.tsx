import { fetchRepositoryChoices, saveRepositoryPriorities } from "@carlnotes/client/billingClient"
import { isActiveRepository } from "@carlnotes/contracts/inspectionRepositoryChoices"
import { useQuery } from "@tanstack/react-query"
import type { ComponentType, ReactNode } from "react"
import { useState } from "react"

type Slot = ComponentType<{ children: ReactNode }>
export type RepositoryPriorityElements = {
	Panel: Slot
	Row: Slot
	Heading: Slot
	Name: Slot
	Note: Slot
	Action: ComponentType<{
		label: string
		accessibleName?: string
		isHighlighted?: boolean
		disabled?: boolean
		onPress: () => void
	}>
}

/** Choose which repositories keep running before opening the billing portal or after a downgrade. */
export function RepositoryPriorities({ ownerId, elements }: { ownerId: string; elements: RepositoryPriorityElements }) {
	const { Panel, Row, Heading, Name, Note, Action } = elements
	const { data, refetch, isError } = useQuery({
		queryKey: ["repository-priorities", ownerId],
		queryFn: fetchRepositoryChoices,
		gcTime: 0,
	})
	const [order, setOrder] = useState<number[] | null>(null)
	const [message, setMessage] = useState("")
	const [saving, setSaving] = useState(false)
	if (isError) {
		return <Action label="Reload repositories" onPress={() => void refetch()} />
	}
	if (!data || data.repositories.length < 2) {
		return null
	}

	// Edit a local order until the owner saves it.
	const repositoryIds = order ?? data.repositories.map((repository) => repository.id)
	const repositoriesById = new Map(data.repositories.map((repository) => [repository.id, repository]))
	function move(index: number, delta: number): void {
		const next = repositoryIds.slice()
		const [id] = next.splice(index, 1)
		if (id === undefined) {
			return
		}
		next.splice(index + delta, 0, id)
		setOrder(next)
		setMessage("")
	}
	async function save(): Promise<void> {
		setSaving(true)
		try {
			if (!(await saveRepositoryPriorities(repositoryIds))) {
				throw new Error("Selection changed")
			}
			await refetch()
			setOrder(null)
			setMessage("Repository order saved.")
		} catch {
			setMessage("Couldn’t save your choices. Reload the page and try again.")
		} finally {
			setSaving(false)
		}
	}
	return (
		<Panel>
			<Heading>Active repositories</Heading>
			<Note>
				Put the repositories you want to keep first. Your plan covers {data.limit}. Other inspections pause and keep
				their history.
			</Note>
			{repositoryIds.map((id, index) => {
				const repository = repositoriesById.get(id)
				if (!repository) {
					return null
				}
				return (
					<Row key={id}>
						<Name>
							{index + 1}. {repository.name}
						</Name>
						{!isActiveRepository(data, id) && <Note>Paused</Note>}
						<Action
							label="Up"
							accessibleName={`Move ${repository.name} up`}
							disabled={!index || saving}
							onPress={() => move(index, -1)}
						/>
						<Action
							label="Down"
							accessibleName={`Move ${repository.name} down`}
							disabled={index === repositoryIds.length - 1 || saving}
							onPress={() => move(index, 1)}
						/>
					</Row>
				)
			})}
			<Action label="Save order" disabled={saving} onPress={() => void save()} />
			{message && <Note>{message}</Note>}
		</Panel>
	)
}

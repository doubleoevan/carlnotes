import type { InstalledRepository, readInstalledRepositories } from "@carlnotes/client/inspectionClient"
import { useEffect, useRef, useState } from "react"
import { isFocusedAndOnline, subscribeToFocusAndOnline } from "../lib/focusAndOnline"
import type { NewInspectionDialogElements } from "./NewInspectionDialog"

/** Refresh installed repositories when the owner returns from GitHub. */
export function InspectionRepositoryPicker({
	loadRepositories,
	elements: { Button, Line, RepositorySelect, Alternative, connectGithub },
	isBusy,
	selectedGrantId,
	onWarning,
	onPick,
}: {
	elements: NewInspectionDialogElements
	isBusy: boolean
	loadRepositories: typeof readInstalledRepositories
	selectedGrantId?: string
	onWarning: (message: string) => void
	onPick: (repository: InstalledRepository) => void
}) {
	const [repositories, setRepositories] = useState<InstalledRepository[] | null>()
	const [nextCursor, setNextCursor] = useState<string | null>()
	const [isLoadingMore, setIsLoadingMore] = useState(false)
	const requestNumber = useRef(0)
	async function loadMore(): Promise<void> {
		if (!nextCursor || isLoadingMore) {
			return
		}
		const requestNumberAtStart = ++requestNumber.current
		setIsLoadingMore(true)
		try {
			const repositoryPage = await loadRepositories(nextCursor)
			if (requestNumberAtStart === requestNumber.current) {
				setRepositories((previousRepositories) => [...(previousRepositories ?? []), ...repositoryPage.repositories])
				setNextCursor(repositoryPage.nextCursor)
			}
		} catch {
			if (requestNumberAtStart === requestNumber.current) {
				onWarning("Couldn’t load more repositories. Try again.")
			}
		} finally {
			if (requestNumberAtStart === requestNumber.current) {
				setIsLoadingMore(false)
			}
		}
	}
	useEffect(() => {
		if (!connectGithub) {
			return
		}
		function refreshRepositories(): void {
			const requestNumberAtStart = ++requestNumber.current
			setIsLoadingMore(false)
			setNextCursor(null)
			loadRepositories().then(
				(repositoryPage) => {
					if (requestNumberAtStart === requestNumber.current) {
						setRepositories(repositoryPage.repositories)
						setNextCursor(repositoryPage.nextCursor)
					}
				},
				() => {
					if (requestNumberAtStart === requestNumber.current) {
						setRepositories(null)
					}
				},
			)
		}
		refreshRepositories()
		const unsubscribe = subscribeToFocusAndOnline(() => {
			if (isFocusedAndOnline()) {
				refreshRepositories()
			}
		})
		return () => {
			requestNumber.current++
			unsubscribe()
		}
	}, [connectGithub, loadRepositories])
	if (!connectGithub) {
		return null
	}

	// The connection button is available even before the first installation.
	const connect = (): void => {
		void connectGithub().catch(() => onWarning("Couldn’t connect GitHub. Try again."))
	}
	return (
		<>
			<Button label="Connect GitHub" variant="outline" isDisabled={isBusy} onPress={connect} />
			{repositories === undefined && <Line tone="muted" text="Loading repositories…" />}
			{repositories === null && <Line tone="error" text="Couldn’t load connected repositories." />}
			{repositories && repositories.length > 0 && (
				<RepositorySelect
					label="Connected repositories"
					placeholder="Choose a repository"
					options={repositories.map((repository) => ({
						value: repository.id,
						label: repository.isPrivate ? `${repository.fullName} · Private` : repository.fullName,
					}))}
					values={selectedGrantId ? [selectedGrantId] : []}
					onUpdateValues={([id]) => {
						const repository = repositories.find((repository) => repository.id === id)
						if (repository && !isBusy) {
							onPick(repository)
						}
					}}
					isDisabled={isBusy}
					emptyLabel="Nothing matches."
				/>
			)}
			{nextCursor && (
				<Button
					label={isLoadingMore ? "Loading repositories…" : "Load more repositories"}
					variant="outline"
					isDisabled={isBusy || isLoadingMore}
					onPress={loadMore}
				/>
			)}
			<Alternative label="or" />
		</>
	)
}

import type { InstalledRepository, readInstalledRepositories } from "@carlnotes/client/inspectionClient"
import { useEffect, useState } from "react"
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
	useEffect(() => {
		if (!connectGithub) {
			return
		}
		let requestNumber = 0
		function refreshRepositories(): void {
			const requestNumberAtStart = ++requestNumber
			loadRepositories().then(
				(rows) => {
					if (requestNumberAtStart === requestNumber) {
						setRepositories(rows)
					}
				},
				() => {
					if (requestNumberAtStart === requestNumber) {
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
			requestNumber++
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
			<Alternative label="or" />
		</>
	)
}

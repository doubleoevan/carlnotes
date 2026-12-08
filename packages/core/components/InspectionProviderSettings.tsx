import { fetchInspectionConnection, saveInspectionConnection } from "@carlnotes/client/billingClient"
import {
	type InspectionConnectionChange,
	type InspectionConnectionState,
	type InspectionProvider,
	inspectionConnectionChange,
	inspectionProviders,
} from "@carlnotes/contracts/inspectionProviders"
import { useQuery } from "@tanstack/react-query"
import { type ComponentType, type ReactNode, useState } from "react"
import type { RepositoryPriorityElements } from "./RepositoryPriorities"

type FieldProps = { label: string; value: string; onChange: (text: string) => void; secret?: boolean }
export type InspectionProviderElements = RepositoryPriorityElements & {
	Choice: ComponentType<{
		label: string
		options: { value: string; label: string }[]
		value: string
		isDisabled: boolean
		onChange: (value: string) => void
	}>
	Field: ComponentType<FieldProps & { action?: ReactNode; placeholder?: string }>
	MonthlyLimit: ComponentType<Omit<FieldProps, "secret"> & { currencySymbol: string; placeholder: string }>
}
type Props = { ownerId: string; elements: InspectionProviderElements }
const names = { anthropic: "Anthropic", openai: "OpenAI", bedrock: "Amazon Bedrock", vertex: "Google Vertex AI" }
const providerOptions = inspectionProviders.map((value) => ({ value, label: names[value] }))
const bedrockAccessMethods = [
	{ value: "role", label: "Use IAM role" },
	{ value: "keys", label: "Use access keys" },
]
const fields = {
	apiKey: "API key",
	region: "AWS region",
	roleArn: "IAM role ARN",
	accessKeyId: "Access key ID",
	secretAccessKey: "Secret access key",
	sessionToken: "Session token (optional)",
	project: "Project ID",
	location: "Location",
	serviceAccount: "Service account JSON",
}
type Field = keyof typeof fields
type Entry = Partial<Record<Field, string>>
function credentialFields(provider: InspectionProvider, role: boolean): Field[] {
	if (provider === "vertex") {
		return ["project", "location", "serviceAccount"]
	}
	if (provider === "bedrock") {
		return role ? ["region", "roleArn"] : ["region", "accessKeyId", "secretAccessKey", "sessionToken"]
	}
	return ["apiKey"]
}
function limitText(cents: number | null): string {
	return cents ? String(cents / 100) : ""
}
function credentials(provider: InspectionProvider, values: Entry, role: boolean): unknown {
	if (provider === "vertex") {
		const account = JSON.parse(values.serviceAccount ?? "")
		return {
			provider,
			project: values.project,
			location: values.location,
			clientEmail: account.client_email,
			privateKey: account.private_key,
		}
	}
	if (provider === "bedrock") {
		const { region, roleArn, accessKeyId, secretAccessKey, sessionToken } = values
		const access = role ? { roleArn } : { accessKeyId, secretAccessKey, sessionToken: sessionToken || undefined }
		return { provider, region, access }
	}
	return { provider, apiKey: values.apiKey }
}

/** Keep the account card in place while the owner's model access loads. */
export function InspectionProviderSettings({ ownerId, elements }: Props) {
	const { Panel, Heading, Note } = elements
	const { data, refetch, isError } = useQuery({
		queryKey: ["inspection-provider", ownerId],
		queryFn: fetchInspectionConnection,
		gcTime: 0,
	})
	return (
		<Panel>
			<Heading>Connected AI keys</Heading>
			{data ? (
				<InspectionProviderForm elements={elements} data={data} refetch={refetch} />
			) : (
				<Note>{isError ? "Could not load model access." : "Loading model access…"}</Note>
			)}
		</Panel>
	)
}

// Keep credentials in the mounted form and out of the query cache.
function InspectionProviderForm({
	elements,
	data,
	refetch,
}: {
	elements: InspectionProviderElements
	data: InspectionConnectionState
	refetch: () => Promise<unknown>
}) {
	const { Row, Note, Action, Name, MonthlyLimit } = elements
	const [provider, setProvider] = useState<InspectionProvider>("anthropic")
	const [values, setValues] = useState<Entry>({})
	const [role, setRole] = useState(true)
	const [limit, setLimit] = useState<string>()
	const [busy, setBusy] = useState(false)
	const [message, setMessage] = useState("")
	const [editing, setEditing] = useState(false)
	const [confirmRemoval, setConfirmRemoval] = useState(false)
	const { version } = data
	const dollars = limit ?? limitText(data.monthlyLimitCents)
	const monthlyLimitCents = Math.round(Number(dollars) * 100)
	async function save(change: InspectionConnectionChange): Promise<void> {
		if (busy) {
			return
		}
		setBusy(true)
		setMessage("")
		setValues({})
		try {
			await saveInspectionConnection(change)
			setLimit(undefined)
			setEditing(false)
			setConfirmRemoval(false)
			setMessage(change.action === "remove" ? "Model access removed." : "Model settings saved.")
		} catch {
			setMessage("Could not save those settings. Check provider access and try again.")
		} finally {
			await refetch()
			setBusy(false)
		}
	}
	function connect(): void {
		try {
			const credential = credentials(provider, values, role)
			const change = inspectionConnectionChange.parse({ action: "connect", credential, version, monthlyLimitCents })
			void save(change)
		} catch {
			setMessage("Check the credential fields and enter a positive monthly limit.")
		}
	}
	return (
		<>
			<Note>
				Your provider bills you for model calls. CarlNotes covers speech and film. Your repository code isn’t sent when
				you connect.
			</Note>
			<MonthlyLimit
				label="Monthly model limit"
				currencySymbol="$"
				placeholder="0"
				value={dollars}
				onChange={(value) => {
					// Accept cents and the decimal comma on mobile keyboards.
					const amount = value.replace(",", ".")
					if (/^\d*(?:\.\d{0,2})?$/.test(amount)) {
						setLimit(amount)
					}
				}}
			/>
			{data.provider && (
				<>
					<Name>
						{names[data.provider]} · {data.selectedModel ?? "No active model"}
					</Name>
					{data.stale && <Note>Refresh the model list to verify access.</Note>}
					<Row>
						<Action label="Refresh" disabled={busy} onPress={() => void save({ action: "refresh", version })} />
						<Action
							label="Replace credentials"
							disabled={busy}
							onPress={() => {
								setProvider(data.provider ?? "anthropic")
								setEditing(true)
								setValues({})
							}}
						/>
						<Action
							label={confirmRemoval ? "Confirm removal" : "Remove access"}
							disabled={busy}
							onPress={() => (confirmRemoval ? void save({ action: "remove", version }) : setConfirmRemoval(true))}
						/>
						{confirmRemoval && <Action label="Cancel" onPress={() => setConfirmRemoval(false)} />}
					</Row>
					{confirmRemoval && <Note>Removing access pauses inspections. Your reports and Binder stay available.</Note>}
					<PerformanceModels
						elements={elements}
						data={data}
						busy={busy}
						save={save}
						monthlyLimitCents={monthlyLimitCents}
					/>
				</>
			)}
			{(!data.provider || editing) && (
				<>
					<ProviderFields
						elements={elements}
						data={data}
						provider={provider}
						setProvider={setProvider}
						role={role}
						setRole={setRole}
						busy={busy}
						values={values}
						setValues={setValues}
						onConnect={connect}
					/>
					{editing && (
						<Row>
							<Action
								label="Cancel"
								disabled={busy}
								onPress={() => {
									setEditing(false)
									setValues({})
								}}
							/>
						</Row>
					)}
				</>
			)}
			{message && <Note>{message}</Note>}
			{data.events.length > 0 && <Name>Recent changes</Name>}
			{data.events.map((event) => (
				<Note key={event.createdAt}>
					{event.createdAt.slice(0, 10)} · {names[event.provider]} · {event.action} {event.modelId ?? ""}
				</Note>
			))}
		</>
	)
}

function ProviderFields({
	elements,
	data,
	provider,
	setProvider,
	role,
	setRole,
	busy,
	values,
	setValues,
	onConnect,
}: {
	onConnect: () => void
	elements: InspectionProviderElements
	data: InspectionConnectionState
	provider: InspectionProvider
	setProvider: (provider: InspectionProvider) => void
	role: boolean
	setRole: (role: boolean) => void
	busy: boolean
	values: Entry
	setValues: React.Dispatch<React.SetStateAction<Entry>>
}) {
	const { Name, Row, Action, Field, Choice } = elements
	// Only single-key providers have room for Connect beside the field.
	const providerFields = credentialFields(provider, role)
	const isSingleField = providerFields.length === 1
	const hasCredentials = providerFields.every((field) => field === "sessionToken" || values[field]?.trim())
	const connectButton = (
		<Action
			label={busy ? "Checking access…" : "Connect API key"}
			disabled={busy || !hasCredentials}
			isHighlighted
			onPress={onConnect}
		/>
	)
	return (
		<>
			<Row>
				<Choice
					label="Model provider"
					options={providerOptions}
					value={provider}
					isDisabled={busy}
					onChange={(value) => {
						const selectedProvider = inspectionProviders.find((id) => id === value)
						if (selectedProvider && selectedProvider !== provider) {
							setProvider(selectedProvider)
							setValues({})
						}
					}}
				/>
				{provider === "bedrock" && (
					<Choice
						label="Bedrock access method"
						options={bedrockAccessMethods}
						value={role ? "role" : "keys"}
						isDisabled={busy}
						onChange={(method) => {
							setRole(method === "role")
							setValues({})
						}}
					/>
				)}
			</Row>
			{provider === "bedrock" && role && <Name>External ID · {data.externalId}</Name>}
			{providerFields.map((id) => (
				<Field
					key={id}
					label={fields[id]}
					placeholder={id === "apiKey" ? "API Key" : undefined}
					action={isSingleField ? connectButton : undefined}
					secret={["apiKey", "secretAccessKey", "sessionToken", "serviceAccount"].includes(id)}
					value={values[id] ?? ""}
					onChange={(value) => setValues((previous) => ({ ...previous, [id]: value }))}
				/>
			))}
			{!isSingleField && <Row>{connectButton}</Row>}
		</>
	)
}

function PerformanceModels({
	elements,
	data,
	busy,
	save,
	monthlyLimitCents,
}: {
	elements: InspectionProviderElements
	data: InspectionConnectionState
	busy: boolean
	save: (change: InspectionConnectionChange) => Promise<void>
	monthlyLimitCents: number
}) {
	const { Name, Row, Action } = elements
	const { version } = data
	return (
		<>
			<Name>Performance model</Name>
			{data.models.map((model) => (
				<Row key={model.id}>
					<Name>
						{model.id}
						{model.recommended ? " · Recommended" : ""}
					</Name>
					<Action
						disabled={busy || !model.tested}
						label={modelLabel(model, data.selectedModel)}
						accessibleName={`${modelLabel(model, data.selectedModel)} ${model.id}`}
						onPress={() => void save({ action: "select", version, modelId: model.id, monthlyLimitCents })}
					/>
				</Row>
			))}
		</>
	)
}
function modelLabel(model: { id: string; tested: boolean }, selected: string | null): string {
	if (!model.tested) {
		return "Not tested yet"
	}
	return model.id === selected ? "Save limit" : "Use model"
}

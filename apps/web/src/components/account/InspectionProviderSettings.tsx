import {
	type InspectionProviderElements,
	InspectionProviderSettings as SharedInspectionProviderSettings,
} from "@carlnotes/core/components/InspectionProviderSettings"
import { Input } from "@/components/primitives/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/primitives/select"
import { repositoryPriorityElements } from "./RepositoryPriorities"

const elements: InspectionProviderElements = {
	...repositoryPriorityElements,
	Choice: ({ label, options, value, isDisabled, onChange }) => (
		<Select value={value} disabled={isDisabled} onValueChange={onChange}>
			<SelectTrigger size="sm" aria-label={label}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{options.map(({ value, label }) => (
					<SelectItem key={value} value={value}>
						{label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	),
	MonthlyLimit: ({ label, currencySymbol, placeholder, value, onChange }) => (
		<label className="flex items-center gap-2 text-sm" htmlFor="inspection-monthly-limit">
			{label}
			<span aria-hidden="true" className="-mr-1">
				{currencySymbol}
			</span>
			<Input
				id="inspection-monthly-limit"
				className="h-8 w-32 shrink-0 px-2 tabular-nums"
				type="number"
				inputMode="decimal"
				min="0.01"
				step="0.01"
				placeholder={placeholder}
				value={value}
				onChange={(event) => onChange(event.target.value)}
			/>
		</label>
	),
	Field: ({ label, secret, value, onChange, action, placeholder }) => (
		<div className="flex min-w-0 items-end gap-2">
			<label
				className="grid min-w-0 max-w-sm flex-1 gap-1 text-sm"
				htmlFor={`inspection-${label.replaceAll(" ", "-")}`}
			>
				<span className={placeholder ? "sr-only" : undefined}>{label}</span>
				<Input
					placeholder={placeholder}
					id={`inspection-${label.replaceAll(" ", "-")}`}
					autoComplete="off"
					autoCapitalize="none"
					spellCheck={false}
					type={secret ? "password" : "text"}
					value={value}
					onChange={(event) => onChange(event.target.value)}
				/>
			</label>
			{action}
		</div>
	),
}
export function InspectionProviderSettings({ ownerId }: { ownerId: string }) {
	return <SharedInspectionProviderSettings elements={elements} ownerId={ownerId} />
}

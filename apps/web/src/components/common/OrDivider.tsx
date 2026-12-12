// the word between two ways to do one thing, centered between two lines across the width

/**
 * Shows a label centered between two thin lines, muted, or larger and bold in the text's color if emphasized.
 */
export function OrDivider({ label, isEmphasized = false }: { label: string; isEmphasized?: boolean }) {
	return (
		<div className="flex items-center gap-3">
			<span className="bg-muted-foreground/40 h-px flex-1" />
			<span className={isEmphasized ? "text-lg font-bold" : "text-muted-foreground text-sm font-semibold"}>
				{label}
			</span>
			<span className="bg-muted-foreground/40 h-px flex-1" />
		</div>
	)
}

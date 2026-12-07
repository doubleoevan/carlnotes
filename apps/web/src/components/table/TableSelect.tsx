import { cn } from "@carlnotes/nightshift/classNames"
import { ChevronDown } from "lucide-react"
import type { ComponentProps } from "react"
import { TABLE_CONTROL_CLASS } from "@/lib/styleClasses"

/** Keeps the native menu and gives the chevron the same inset on every browser. */
export function TableSelect({ className, ...props }: ComponentProps<"select">) {
	return (
		<span className="relative inline-flex items-center align-middle">
			<select
				className={cn(
					TABLE_CONTROL_CLASS,
					"peer appearance-none pr-7 pl-2 forced-colors:appearance-auto forced-colors:pr-2",
					className,
				)}
				{...props}
			/>
			<ChevronDown
				aria-hidden="true"
				className="pointer-events-none absolute right-1.5 size-3.5 peer-disabled:opacity-50 forced-colors:hidden"
			/>
		</span>
	)
}

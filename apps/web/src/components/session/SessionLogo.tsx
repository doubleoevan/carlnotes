import { CoffeeMug } from "@/components/branding/CoffeeMug"
import { AnchorLink } from "@/components/common/AnchorLink"
import { LOGO_CLASS } from "@/lib/styleClasses"

/**
 * The logo above a page without the site's header. The logo links home.
 */
export function SessionLogo() {
	return (
		<AnchorLink href="/" className="mx-auto mb-8 flex items-center gap-2">
			{/* nudged up 3 pixels to optically center the cup on the logo's text */}
			<CoffeeMug className="text-primary -translate-y-[3px] size-10" />
			<span className={LOGO_CLASS}>CarlNotes</span>
		</AnchorLink>
	)
}

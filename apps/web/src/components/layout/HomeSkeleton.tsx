import { TopicUpdatesListSkeleton } from "@carlnotes/core/components/TopicUpdatesListSkeleton"
import { HOME_SECTION_VALUES } from "@carlnotes/core/lib/homeFaces"
import { AccordionSection } from "@/components/common/AccordionSection"
import { CardsRowSkeleton } from "@/components/common/CardsSection"
import { Accordion } from "@/components/primitives/accordion"
import { TOPIC_UPDATES_LAYOUT, TOPIC_UPDATES_SKELETON_ELEMENTS } from "@/components/social/topicUpdatesLayout"
import { HOME_ACCORDION_CLASS } from "@/lib/styleClasses"

/** Shows the same card sections while the router starts and while Home loads its data. */
export function HomeSkeleton({ includeNews = false }: { includeNews?: boolean }) {
	return (
		<div aria-hidden="true" inert>
			{/* the mounted Home page already renders its own live news section */}
			{includeNews && (
				<div className="mt-3">
					<TopicUpdatesListSkeleton {...TOPIC_UPDATES_SKELETON_ELEMENTS} elements={TOPIC_UPDATES_LAYOUT} />
				</div>
			)}
			<Accordion type="multiple" value={HOME_SECTION_VALUES} className={HOME_ACCORDION_CLASS}>
				{HOME_SECTION_VALUES.map((sectionValue, sectionIndex) => (
					<AccordionSection key={sectionValue} value={sectionValue} title="" isLoading>
						<CardsRowSkeleton isFullPage={sectionIndex === 0} />
					</AccordionSection>
				))}
			</Accordion>
		</div>
	)
}

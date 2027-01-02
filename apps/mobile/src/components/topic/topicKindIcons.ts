import type { TopicKindIcon } from "@carlnotes/contracts/topicKinds"
import { Coffee, CpuAi, type LucideIcon, Rocket } from "lucide-react-native"
import { InspectionIcon } from "@/components/inspection/inspectionIcon"

// the icon of each kind of Topic, which its image, its filter and its button show
export const TOPIC_KIND_ICONS: Record<TopicKindIcon, LucideIcon> = {
	coffee: Coffee,
	inspection: InspectionIcon,
	cpuAi: CpuAi,
	rocket: Rocket,
}

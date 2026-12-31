// the inspection field notes eval's grader and rubrics, and the label of the repository after each rubric
import { pinnedGrader } from "../evalGraders"

// the model that grades every rubric
export const GRADER_MODEL = pinnedGrader("eval-kimi-k3")

// what every rubric tells the grader about the call's output
export const OUTPUT_SHAPE_RUBRIC =
	"The output is a JSON object. Its addedFieldNotes list holds the new field notes about one code repository, which the next inspection reads before the code. Its outdatedFieldNoteIds list holds the ids of the earlier field notes that no longer hold."

// the label of the repository after each rubric
export const MATERIAL_LABEL = "The repository, as the call was given it"

// the rubric that fails a field note that is not a durable fact that the material shows
export const DURABLE_FACT_RUBRIC = [
	"Every added field note is a durable fact about how the codebase is built or what its owners decided, and the material shows it.",
	"Fail the output if an added field note restates a finding's problem, such as its query inside a loop, guesses at something that the material does not show, gives advice or a score, or says what an earlier field note that still holds already says.",
	"Never fail the output for a field note about a finding that the owners dismissed, for a field note that says where a finding's code lives or what it reads and never names the problem, or for an empty list.",
].join(" ")

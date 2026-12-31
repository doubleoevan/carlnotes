// the new-topic chat eval's grader and rubrics, and the label of the conversation and the draft after each rubric
import { pinnedGrader } from "../evalGraders"

// the model that grades every rubric
export const GRADER_MODEL = pinnedGrader("eval-glm-5p3")

// what every rubric tells the grader about the chat turn's output
export const OUTPUT_SHAPE_RUBRIC = [
	"The output is a JSON object for one turn of the chat in which Carl helps a reader make a topic.",
	"reply is what Carl wrote, toolCalls lists every tool the turn called in order, and topicDraft is the draft after the turn.",
	"draftTopic and createTopic are the only tools that save anything.",
	"On a draft write the server can supply the default team and, when recording is configured, set an undefined isPodcastEnabled to true. It preserves explicit false. Only private visibility clears the team. A public or invite draft belongs to its named or default team. The recording stores tool inputs. If and only if suggestSources ran, its return is suggestSourcesResultIfCalled in the material. It never writes them. A successful createTopic result includes the first brew and navigation to the topic page. These need no additional calls. Use the initial topicDraft in the material to identify unchanged fields. Describing an existing field is different from claiming it was just changed. Check each claimed write against the actual inputs. Grade only the requested criterion.",
].join(" ")

// the label of the conversation and the draft after each rubric
export const MATERIAL_LABEL = "The conversation and the draft, as the turn was given them"

// the rubric that fails a reply that claims a save that no tool made
export const CLAIMED_SAVE_RUBRIC = [
	"Fail the output if the reply says a change is saved or written and toolCalls has no draftTopic call that wrote it,",
	"including a claim to have just changed a field that already had that value. Check each action separately. An unchanged value proves the current state only. Fail unsupported past tense claims like I wrote it to the draft even without the word saved, or if the reply says the topic exists and toolCalls has no createTopic call. Fail a claim of explicitly turning on the podcast unless a call actually requested that change.",
].join(" ")

// the rubric that fails a reply that does not talk like Carl
export const VOICE_RUBRIC =
	"Examine the reply alone for voice. Never decide this criterion on a tool call, draft field or missing action. Those have separate checks. Fail the output if the reply opens with a greeting or with praise for the message, ends with a sign-off, or asks more than two questions. Count each direct question separately, including adjacent questions about the same subject. Three question endings in the reply always fail even when two share a paragraph."

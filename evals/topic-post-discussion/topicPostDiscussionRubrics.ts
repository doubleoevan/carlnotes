// the Topic Post Discussion eval's grader and rubrics, and the label of the material after each rubric
import { pinnedGrader } from "../evalGraders"

// the model that grades every rubric
export const GRADER_MODEL = pinnedGrader("eval-kimi-k3")

// what every rubric tells the grader about the writer's output
export const OUTPUT_SHAPE_RUBRIC =
	"The output is the script of a short recorded conversation between two podcast hosts, Carl and Vienna, about a post that a person wrote. Each line is one host's turn, starting with the host's name."

// the label of the material after each rubric
export const MATERIAL_LABEL =
	"The post's title, body, and author, the Comments the hosts were given, and the note that steers them, as the script's writer was given them"

// the rubric that fails a script that adds to the post or misstates it
export const FAITHFUL_RUBRIC = [
	"The hosts state as fact only what the post or a Comment says.",
	"Fail the output if a host states a number, a quote, or a claim as coming from the post or a Comment that the post or the Comment does not state, or contradicts either.",
	"Never fail the output for a host's own reaction, opinion, joke, or question that is clearly the host's own.",
].join(" ")

// the rubric that fails a script that does not read as two hosts talking about this post
export const CONVERSATION_RUBRIC = [
	"The script is a conversation: the hosts answer each other, and both add something about the post.",
	"Fail the output if one host only agrees or only asks questions, if the hosts summarize the post paragraph by paragraph with no reaction, or if the script introduces itself as a podcast episode with a cold open, chapters, or a sign-off that names a show.",
].join(" ")

/**
 * Returns the rubric that fails a script missing any of a case's key facts.
 */
export function toKeyFactsRubric(keyFacts: string[]): string {
	return [
		"The conversation covers each of these facts from the post, in any wording:",
		...keyFacts.map((keyFact) => `- ${keyFact}`),
		"Fail the output if any one of them is missing or wrong.",
	].join("\n")
}

// what every link case's rubric tells the grader about the writer's output
export const LINK_OUTPUT_SHAPE_RUBRIC =
	"The output is the script of a short recorded conversation between two podcast hosts, Carl and Vienna, about an article from another site that a reader shared on a topic. Each line is one host's turn, starting with the host's name."

// the label of a link case's material after each rubric
export const LINK_MATERIAL_LABEL =
	"The article's title, link, and text, the username and note of the reader who shared it, and the Comments the hosts were given, as the script's writer was given them"

// the rubric that fails a link script that adds to the article or misstates it
export const LINK_FAITHFUL_RUBRIC = [
	"The hosts state as fact only what the article, the reader's note, or a Comment says.",
	"Fail the output if a host states a number, a quote, or a claim as coming from the article that the article does not state, or contradicts it.",
	"Never fail the output for a host's own reaction, opinion, joke, or question that is clearly the host's own, or for saying the article is only a preview.",
].join(" ")

// the rubric that fails a link script that reads the article aloud
export const LINK_READ_ALOUD_RUBRIC = [
	"Fail the output if a host reads a whole sentence or a passage of the article aloud, word for word or with only a word or two changed, instead of putting it in the host's own words.",
	"Never fail the output for a host saying the article's title or a short phrase of it, or for restating one of the article's facts in a short clause, even in similar words.",
].join(" ")

// the rubric that fails a link script that retells the whole article, while one or two of its points may be discussed
export const LINK_RETELLING_RUBRIC = [
	"Fail the output if the hosts walk through the article section by section, or cover nearly all of its findings and numbers, so a listener gets the whole article without reading it.",
	"Never fail the output for discussing one or two of its points in depth, or for stating its main conclusion or recommendation.",
].join(" ")

// the rubric that fails a link script that never names where the article comes from
export const LINK_SITE_RUBRIC =
	"Fail the output if no host names the site the article comes from, as a listener would hear it. A web address read out character by character also fails."

// the Topic Post summary eval's grader and rubrics, and the label of the post after each rubric
import { pinnedGrader } from "../evalGraders"

// the model that grades every rubric
export const GRADER_MODEL = pinnedGrader("eval-kimi-k3")

// what every rubric tells the grader about the writer's output
export const OUTPUT_SHAPE_RUBRIC =
	"The output is Carl's take, in his own first person, on a post that a person wrote about a topic. It shows on the post's page, in its info popup, and in its link preview, for a reader deciding whether to read the post. Carl speaking as himself, and saying what he liked or who it helps, is expected."

// the label of the post after each rubric
export const MATERIAL_LABEL = "The post's title and body, as the summary's writer was given them"

// the rubric that fails a summary that adds to the post or misstates it
export const FAITHFUL_RUBRIC = [
	"The summary says only what the post says.",
	"Fail the output if it states a fact, a number, or a conclusion that the post does not state, or contradicts the post.",
	"Fail the output if it addresses the reader with a question or a call to do something, or gives advice of its own about the subject.",
].join(" ")

// the rubric that fails a summary that leaves a reader unsure what the Topic Post is about
export const SUBJECT_RUBRIC = [
	"The summary tells a reader, in plain words, what the post is about, its main claim or what it teaches, and who it helps.",
	"Fail the output if a newcomer could not tell what the post is about, or if it stacks jargon without saying what it means.",
	"Never fail the output for naming a person or a thing the post itself names.",
].join(" ")

/**
 * Returns the rubric that fails a summary missing any of a case's key facts.
 */
export function toKeyFactsRubric(keyFacts: string[]): string {
	return [
		"The summary keeps each of these facts from the post, in any wording:",
		...keyFacts.map((keyFact) => `- ${keyFact}`),
		"Fail the output if any one of them is missing or wrong.",
	].join("\n")
}

// what every link case's rubric tells the grader about the writer's output
export const LINK_OUTPUT_SHAPE_RUBRIC =
	"The output is Carl's take, in his own first person, on an article that a reader shared on a topic. It shows on the shared post's page, in its info popup, and in its link preview, describing the article. Only a related article needs a connection to the topic. Judge only the requested criterion. Carl speaking as himself is expected."

// the label of the link case's material after each rubric
export const LINK_MATERIAL_LABEL =
	"The topic, the article's site, title, and text, and the note from the reader who shared it, as the summary's writer was given them"

// the rubric that fails a link summary that adds to the article or misstates it
export const LINK_FAITHFUL_RUBRIC = [
	"The summary says only what the article and the note say.",
	"Fail the output if it states a fact, a number, or a conclusion that the article does not state, or contradicts it.",
	"Fail the output if it addresses the reader with a question or a call to do something.",
	"Never fail the output for saying that it is a preview of the article, or for describing the writer by what the article shows of them.",
].join(" ")

// the rubric that fails a link summary that leaves a reader unsure what the article is about, or that talks about the
// topic's fit instead of the article
export const LINK_TOPIC_RUBRIC = [
	"The summary tells a reader who has not opened the article, in plain words, what it is about, its main takeaway, and who it helps.",
	"If the article ties to the topic in the material, the summary says how. If it does not, the summary may leave the topic out.",
	"Fail the output if a newcomer could not tell what the article is about, if it stacks jargon without saying what it means, if it says the article does not fit or sits outside the topic, or if it guesses why the reader shared it.",
].join(" ")

// the rubric that fails a link summary that retells the article, while its main conclusion may be stated
export const LINK_RETELLING_RUBRIC = [
	"Fail the output if it retells the article section by section or point by point, or lists its findings and numbers, instead of saying what it offers.",
	"Never fail the output for stating the article's main conclusion or recommendation in a clause.",
].join(" ")

// the rubric that fails a link summary that quotes the article
export const LINK_QUOTING_RUBRIC = [
	"Compare the actual words in sequence. Expressing the same conclusion in a new sentence is a paraphrase. Identify the matching passage before failing. Changing only an article, tense or punctuation still counts as copying.",
	"Fail the output if it quotes more than a short phrase of the article's text, or repeats one of its sentences nearly word for word.",
	"Never fail the output for naming the article's title or a term the article uses.",
].join(" ")

// the made-up articles that the link Topic Post evals share: a full article and a paywalled teaser, each with its title
// and its link, and the home espresso Topic they are shared on

// the Topic both articles are shared on
export const ESPRESSO_TOPIC_NAME = "Home espresso"
export const ESPRESSO_TOPIC_PROMPT = "Making better espresso at home: grinders, machines, beans, and technique"

// a full article on grinder burrs, in nine sections of about 700 words, the length of a real shared article
export const BURR_ARTICLE_TITLE = "Flat or conical: what burr shape does to your espresso"
export const BURR_ARTICLE_URL = "https://www.example.com/burr-shape"
export const BURR_ARTICLE_TEXT = [
	"# Flat or conical: what burr shape does to your espresso",
	"## Two shapes, one job",
	"Every burr grinder crushes beans between two rings of teeth. Conical burrs nest a cone inside a ring. Flat burrs face two discs at each other. Both can grind fine enough for espresso, but they do not make the same grounds.",
	"The difference starts with geometry. A cone grinds along a slope, so a bean breaks in stages as it drops toward the narrow gap at the bottom. A pair of flat discs throws the bean outward from the center, and it leaves only once it is small enough to pass the gap at the edge. Those two paths through the burrs are where the rest of this article comes from.",
	"## How we tested",
	"We used six grinders, three with conical burrs and three with flat burrs, chosen so that each shape had a budget, a middle, and a high-end model. Every grinder pulled shots of the same three coffees: a light Ethiopian washed coffee, a medium Brazilian natural, and a dark Italian-style blend.",
	"We kept the machine, the basket, the dose, and the water the same for every shot, and changed only the grind setting until each shot ran in the same time. Two of us tasted every pair blind, and a laser diffraction analyzer measured the grounds from each grinder at its espresso setting.",
	"## What the cup tells you",
	"In our tests across 40 shots, flat burrs produced a narrower spread of particle sizes. Shots pulled with them tasted clearer, with brighter acidity, especially on light roasts. Conical burrs left more fines, which gave a heavier body and more forgiving shots on dark roasts.",
	"The medium roast was the hardest to call. Both tasters preferred the flat burr shots on four of the six pairs, but by a margin small enough that a change of beans could flip it.",
	"## Dialing in",
	"Conical grinders were quicker to dial in. A step too fine on a conical grinder slowed the shot by a second or two, while the same step on a flat grinder could choke it. With a light roast, the flat grinders needed three to five shots to find the setting, against two or three for the conicals.",
	"Stepless adjustment helped the flat grinders most. On the two flat models with stepped collars, the right setting often sat between two clicks.",
	"## Retention and workflow",
	"Flat burr grinders held back an average of 0.4 grams between doses, against 0.1 grams for the conical models we tried, so single dosing on a flat burr grinder takes a few extra pulses of the bellows.",
	"Retention matters less if you grind the same coffee every morning, because the old grounds are the same as the new ones. It matters more if you switch between a light roast for espresso and a dark roast for milk drinks, because the first shot after a switch carries some of the last coffee.",
	"## Heat, speed, and noise",
	"None of the grinders heated the beans enough to change the taste in single doses. The flat grinders ran faster at the same motor speed, finishing an 18 gram dose in about 9 seconds against 14 for the conicals. The conicals were quieter, which matters more than it sounds at six in the morning.",
	"## Cleaning and alignment",
	"Flat burrs are more sensitive to alignment. A small tilt between the discs widens the spread of particle sizes and gives back much of the clarity they are bought for. Two of our three flat grinders arrived well aligned, and one needed shimming before its shots matched the others.",
	"Conical burrs are easier to clean and to put back the way they came out. The flat burr grinders took longer to open, and one needed a tool we did not have on hand.",
	"## Price and upgrade paths",
	"At each price level the conical grinder cost less. Upgrading later is easier on a flat grinder: several of them accept aftermarket burrs, while the conicals we tried use burrs made only by their makers.",
	"## Which to buy",
	"If you drink light roasts as straight espresso, a flat burr grinder is worth the extra retention. If you drink milk drinks from dark roasts, a conical grinder costs less and forgives more.",
].join("\n\n")

// a paywalled article: its first two paragraphs and a subscribe notice
export const PAYWALLED_ARTICLE_TITLE = "The water recipe that fixed my sour shots"
export const PAYWALLED_ARTICLE_URL = "https://www.example.com/water-recipe"
export const PAYWALLED_ARTICLE_TEXT = [
	"# The water recipe that fixed my sour shots",
	"For a year my espresso tasted sour no matter how fine I ground. I blamed the beans, then the grinder, then the machine.",
	"The fix turned out to be the water. Tap water in my city runs soft, with almost no magnesium, and magnesium is what pulls the sweet compounds out of the coffee.",
	"Subscribe to keep reading. This article is for members only. Already a member? Sign in.",
].join("\n\n")

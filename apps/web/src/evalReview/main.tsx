import { createRoot } from "react-dom/client"
import { AnswerReview } from "./AnswerReview"
import "./review.css"

const root = document.getElementById("review")
if (root) {
	createRoot(root).render(<AnswerReview />)
}

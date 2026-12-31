import { expect, test } from "bun:test"
import { modelRoutes } from "./evalFingerprint"
import { verifyGrader } from "./evalGraders"

test("a second name or fallback does not make an independent judge", () => {
	// reject both a swapped grader and a matching fallback
	const routes = modelRoutes()
	expect(() => verifyGrader("eval-glm-5p3", routes, ["cheap-model", "score-model"])).toThrow()
	expect(() => verifyGrader("eval-kimi-k3", routes, ["chat-model"])).toThrow()
	verifyGrader("eval-muse-spark-open", routes, ["score-model", "cheap-model"])
	routes.set("eval-glm-5p3", { model: "unverified" })
	expect(() => verifyGrader("eval-glm-5p3", routes, ["cheap-model"])).toThrow()
})

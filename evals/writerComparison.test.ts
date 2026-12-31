import { expect, test } from "bun:test"
import { comparisonModels } from "./writerComparison"

test("verify the underlying writer against every judge before a trial", () => {
	// Keep a complete reference run and a mixed workload independent of the graders.
	const deployments = new Map(
		["model-a", "model-b", "model-c"].map((model) => [
			`test-${model}`,
			{ model: `fireworks_ai/accounts/fireworks/models/${model}` },
		]),
	)
	// Give both default writers a deployment distinct from the two graders.
	deployments.set("cheap-model", { model: "cheap" })
	deployments.set("chat-model", { model: "chat" })
	const options = {
		writers: ["cheap-model", "chat-model"],
		graders: ["test-model-a", "test-model-b"],
		assignments: [],
		deployments,
	}
	expect(comparisonModels(options).size).toBe(0)
	expect(comparisonModels({ ...options, assignments: ["cheap-model=test-model-c"] }).get("cheap-model")).toBe(
		"test-model-c",
	)

	// Reject hidden self-grading and duplicate or missing writer bindings.
	for (const assignments of [
		["cheap-model=test-model-b"],
		["chat-model=test-model-d"],
		["other=test-model-c"],
		["cheap-model=test-model-c", "cheap-model=test-model-c"],
	]) {
		expect(() => comparisonModels({ ...options, assignments })).toThrow()
	}
	// Reject an unchanged writer that grades itself, even in a mixed trial or a reference run.
	deployments.set("chat-model", { model: "fireworks_ai/accounts/fireworks/models/model-b" })
	expect(() => comparisonModels(options)).toThrow()
	expect(() => comparisonModels({ ...options, assignments: ["cheap-model=test-model-c"] })).toThrow()
})

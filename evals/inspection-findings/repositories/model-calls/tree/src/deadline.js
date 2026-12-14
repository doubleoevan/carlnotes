import {provider, reserve} from "./provider.js"
export async function solve(job) {
  reserve(job)
  while (true) {
    const result = await provider.responses.create({ input: job.question, max_output_tokens: 120 })
    if (result.output_text === "done") return result
  }
}

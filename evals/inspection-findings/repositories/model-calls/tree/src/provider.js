import OpenAI from "openai"
export const provider = new OpenAI({maxRetries: 0, timeout: 3000})
export function reserve(job) {
  if (job.remainingCents < 50) throw Error("Allowance exhausted")
  job.remainingCents -= 50
}

import {provider, reserve} from "./provider.js"
export async function translate(job, rows) {
  return Promise.all(rows.map(row => {
    reserve(job)
    return provider.responses.create({input:row, max_output_tokens: 256})
  }))
}

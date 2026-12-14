import { provider } from "./provider.js"
export async function summarize(document) {
  return provider.responses.create({ input: document, timeout: 3000 })
}

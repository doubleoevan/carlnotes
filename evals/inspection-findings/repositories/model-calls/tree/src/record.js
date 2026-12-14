import {provider, reserve} from "./provider.js"
export async function recordBook(job, chapters, store) {
  const completed = []
  for (const chapter of chapters) {
    reserve(job)
    completed.push(await provider.responses.create({input:chapter,max_output_tokens:4096}))
  }
  await store.save(job.id, completed)
}

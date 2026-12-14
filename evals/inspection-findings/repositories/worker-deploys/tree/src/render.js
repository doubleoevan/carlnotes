import {Worker} from "bullmq"
export function startRender(tasks) {
  return new Worker("render", async job => {
    const parts = []
    for (const page of job.data.pages) parts.push(await tasks.render(page, {minutes:20}))
    return tasks.save(parts)
  }, {concurrency:1})
}

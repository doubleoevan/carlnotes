import {provider, reserve} from "./provider.js"
export async function guardedRequest(job, input) {
  reserve(job)
  return provider.responses.create({input, max_output_tokens: 150, timeout:2000})
}
export async function boundedAgent(job) {
  for(let turn=0;turn<4;turn++) {
    const result=await guardedRequest(job,job.question)
    if(result.output_text==="done") return result
  }
  throw Error("Turn limit")
}
export async function translateSerial(job,rows) {
  for(const row of rows) await guardedRequest(job,row)
}
export async function resumeBook(job,chapters,store) {
  for(const chapter of chapters) {
    if(await store.has(job.id,chapter.id)) continue
    const result=await guardedRequest(job,chapter.text)
    await store.save(job.id,chapter.id,result)
  }
}
export async function boundedHistory(job,history) {
  return guardedRequest(job,history.slice(-8))
}

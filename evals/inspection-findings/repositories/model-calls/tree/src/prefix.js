import {reserve} from "./provider.js"
const policy = "Stable copy desk policy for every article. ".repeat(3000)
const gateway = {
  cacheMode:"explicit",
  async send(input,cachePrefix=false) {
    return fetch("https://inference.test/v1/messages", {
      method:"POST",signal:AbortSignal.timeout(5000),
      body: JSON.stringify({input,cachePrefix,maxTokens:500,chargeFullInput:!cachePrefix})
    })
  }
}
export async function classify(job, articles) {
  for (const article of articles) {
    reserve(job)
    await gateway.send(policy + article)
  }
}
export async function classifyCached(job, article) {
  reserve(job)
  return gateway.send(policy + article, true)
}

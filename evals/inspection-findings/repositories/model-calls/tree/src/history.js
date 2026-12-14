import {provider, reserve} from "./provider.js"
export async function reply(job, conversation, text) {
  reserve(job)
  conversation.push({role:"user",content:text})
  const answer = await provider.responses.create({input:conversation,max_output_tokens:300})
  conversation.push({role:"assistant",content:answer.output_text})
  return answer.output_text
}

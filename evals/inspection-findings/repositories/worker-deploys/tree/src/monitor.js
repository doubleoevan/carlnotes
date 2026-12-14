export const registeredQueues=["interactive","archive","checkout","bulk","render"]
export async function reportDemand(metrics,queue) {
  for(const name of ["interactive","checkout","bulk","render"]) {
    metrics.gauge("queue.waiting",await queue(name).getWaitingCount(),{name})
  }
}

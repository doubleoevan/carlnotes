import {Worker} from "bullmq"
export function startJobs(tasks) {
  return new Worker("interactive", job => job.name === "export" ? tasks.exportAll(job, {hours:8}) : tasks.checkout(job), {concurrency:1})
}
export function runArchive(tasks) {
  return new Worker("archive", job => tasks.archive(job), {concurrency:2})
}

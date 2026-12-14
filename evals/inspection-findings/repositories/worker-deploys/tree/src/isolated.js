import {Worker} from "bullmq"
export function fast(tasks) {
  return new Worker("checkout",tasks.checkout,{concurrency:8})
}
export function slow(tasks) {
  return new Worker("bulk",tasks.resumeFromCheckpoint,{concurrency:1})
}

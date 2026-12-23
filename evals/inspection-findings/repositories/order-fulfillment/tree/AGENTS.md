# Order fulfillment guide

The build holds two Gradle projects: `api` in Java and `worker` in Kotlin. `worker` depends on `api`. `api` depends on
no other project.

## Commands

- `gradle build` builds and tests both projects.
- `gradle :api:test` runs the API's tests, and `gradle :worker:test` runs the worker's tests.
- `gradle :api:bootRun` starts the API, and `gradle :worker:bootRun` starts the worker.

## Entry points

`FulfillmentApplication` starts the API and `WorkerApplication` starts the worker. Routes are in the `adapter/in/web`
package of `api` and in the `*Controller.kt` files of `worker`. `PackingWaveJob` starts each packing wave.

## Vocabulary

- A wave is one round of packing. It holds at most 50 orders.
- A shelf is one place in a warehouse that holds one product.
- A scan is one reading of a parcel's label by a carrier.

## Rules

- Both apps answer requests on Netty's event loop threads. Database calls run on `Schedulers.boundedElastic()` in
  `api` and on `Dispatchers.IO` in `worker`.
- Order queries are in `adapter/out/persistence`. A route or a job calls them through a repository or an adapter.

# order-fulfillment

Orders on their way from payment to a carrier: the dispatch report of a warehouse, packing slips and customs forms, the
finance export, carrier rates, packing lists, stock counts, and tracking scans. The API is a Spring Boot app in Java.
The worker is a second Spring Boot app in Kotlin. Both run on WebFlux with one Postgres database.

```bash
DATABASE_URL=jdbc:postgresql://localhost/fulfillment gradle :api:bootRun
DATABASE_URL=jdbc:postgresql://localhost/fulfillment gradle :worker:bootRun
```

`api` holds the entities, the order queries, and the routes that the shop's staff use. `worker` holds the packing
waves, the stock counts, and the routes that carriers call. `worker` reads orders through the repositories of `api`.

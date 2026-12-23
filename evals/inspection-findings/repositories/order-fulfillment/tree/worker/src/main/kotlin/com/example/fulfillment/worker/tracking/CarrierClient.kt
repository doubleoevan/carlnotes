package com.example.fulfillment.worker.tracking

import java.time.Duration
import kotlinx.coroutines.reactor.awaitSingle
import org.springframework.stereotype.Component
import org.springframework.web.reactive.function.client.WebClient

/** Asks the tracking gateway where a shipment is. */
@Component
class CarrierClient {

    private val webClient = WebClient.create("https://tracking.internal")

    /** Reads the newest scan of a shipment. */
    suspend fun readLatestScan(shipmentId: Long): CarrierScan =
        webClient.get()
            .uri("/shipments/{shipmentId}/scans/latest", shipmentId)
            .retrieve()
            .bodyToMono(CarrierScan::class.java)
            .timeout(Duration.ofSeconds(5))
            .awaitSingle()
}

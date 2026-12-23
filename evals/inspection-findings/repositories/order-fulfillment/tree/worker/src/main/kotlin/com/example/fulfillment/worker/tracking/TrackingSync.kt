package com.example.fulfillment.worker.tracking

import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import org.springframework.stereotype.Service

/** Reads the newest scans from the carriers. */
@Service
class TrackingSync(private val carrierClient: CarrierClient) {

    /** Reads the newest scan of each given shipment. */
    suspend fun syncShipments(shipmentIds: List<Long>): List<CarrierScan> = coroutineScope {
        shipmentIds.map { shipmentId -> async { carrierClient.readLatestScan(shipmentId) } }.awaitAll()
    }

    /** Reads the newest scan of each shipment that is due today, a few at a time. */
    suspend fun syncDueShipments(shipmentIds: List<Long>): List<CarrierScan> = coroutineScope {
        val permits = Semaphore(SYNC_CONCURRENCY)
        shipmentIds.map { shipmentId ->
            async { permits.withPermit { carrierClient.readLatestScan(shipmentId) } }
        }.awaitAll()
    }

    private companion object {
        const val SYNC_CONCURRENCY = 8
    }
}

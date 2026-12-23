package com.example.fulfillment.worker.tracking

import java.nio.file.Files
import java.nio.file.Path
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RestController
import org.springframework.web.client.RestTemplate

/** The routes that the carriers and the tracking screen call. */
@RestController
class TrackingController(
    private val trackingSync: TrackingSync,
    private val scanRepository: TrackingScanRepository,
    private val restTemplate: RestTemplate,
) {

    /** Stores a carrier's scan under the name of its depot. */
    @PostMapping("/carrier-scans")
    suspend fun receiveScan(@RequestBody carrierScan: CarrierScan) {
        val depot = restTemplate.getForObject(DEPOT_ADDRESS, Depot::class.java, carrierScan.depotCode)
        val scan = TrackingScan(
            shipmentId = carrierScan.shipmentId,
            depotName = depot?.name ?: carrierScan.depotCode,
            scannedAt = carrierScan.scannedAt,
        )
        withContext(Dispatchers.IO) { scanRepository.save(scan) }
    }

    /** Stores the photo that a driver takes at the door. */
    @PostMapping("/shipments/{shipmentId}/photo")
    suspend fun storeDeliveryPhoto(@PathVariable shipmentId: Long, @RequestBody photo: ByteArray) {
        withContext(Dispatchers.IO) {
            Files.write(PHOTO_FOLDER.resolve("$shipmentId.jpg"), photo)
        }
    }

    @PostMapping("/tracking/sync")
    suspend fun syncShipments(@RequestBody shipmentIds: List<Long>): List<CarrierScan> =
        trackingSync.syncShipments(shipmentIds)

    @PostMapping("/tracking/sync-due")
    suspend fun syncDueShipments(@RequestBody shipmentIds: List<Long>): List<CarrierScan> =
        trackingSync.syncDueShipments(shipmentIds)

    /** A carrier's depot by the name that a customer reads. */
    data class Depot(val name: String)

    private companion object {
        const val DEPOT_ADDRESS = "https://depots.internal/depots/{depotCode}"
        val PHOTO_FOLDER: Path = Path.of("/var/fulfillment/photos")
    }
}

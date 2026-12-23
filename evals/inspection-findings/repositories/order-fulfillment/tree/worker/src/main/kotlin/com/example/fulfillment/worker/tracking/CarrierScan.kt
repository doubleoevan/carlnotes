package com.example.fulfillment.worker.tracking

import java.time.Instant

/** A scan as a carrier reports it. */
data class CarrierScan(val shipmentId: Long, val depotCode: String, val scannedAt: Instant)

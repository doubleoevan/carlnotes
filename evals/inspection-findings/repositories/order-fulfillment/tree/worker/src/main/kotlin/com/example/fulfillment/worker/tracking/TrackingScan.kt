package com.example.fulfillment.worker.tracking

import jakarta.persistence.Entity
import jakarta.persistence.GeneratedValue
import jakarta.persistence.GenerationType
import jakarta.persistence.Id
import jakarta.persistence.Table
import java.time.Instant

/** One reading of a parcel's label by its carrier. */
@Entity
@Table(name = "tracking_scans")
class TrackingScan(
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    val id: Long? = null,
    val shipmentId: Long,
    val depotName: String,
    val scannedAt: Instant,
)

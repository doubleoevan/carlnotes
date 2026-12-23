package com.example.fulfillment.worker.tracking

import org.springframework.data.jpa.repository.JpaRepository

/** The scans that the carriers report. */
interface TrackingScanRepository : JpaRepository<TrackingScan, Long>

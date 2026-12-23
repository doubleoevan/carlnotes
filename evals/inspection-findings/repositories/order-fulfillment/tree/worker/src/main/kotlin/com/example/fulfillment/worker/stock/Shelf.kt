package com.example.fulfillment.worker.stock

import jakarta.persistence.Entity
import jakarta.persistence.GeneratedValue
import jakarta.persistence.GenerationType
import jakarta.persistence.Id
import jakarta.persistence.Table

/** One place in a warehouse and the product that it holds. */
@Entity
@Table(name = "shelves")
class Shelf(
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    val id: Long? = null,
    val warehouseId: Long,
    val sku: String,
    val quantity: Int,
    val reorderLevel: Int,
)

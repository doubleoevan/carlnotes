package com.example.fulfillment.worker.stock

import org.springframework.data.domain.Pageable
import org.springframework.data.jpa.repository.JpaRepository

/** The shelves of every warehouse. */
interface ShelfRepository : JpaRepository<Shelf, Long> {

    fun findByWarehouseIdOrderById(warehouseId: Long, pageable: Pageable): List<Shelf>
}

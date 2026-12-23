package com.example.fulfillment.worker.stock

import org.springframework.data.domain.PageRequest
import org.springframework.stereotype.Service

/** Counts what the shelves hold. */
@Service
class StockCounter(private val shelfRepository: ShelfRepository) {

    /** Lists the products that have fewer items left than their reorder level. */
    fun listLowStock(): List<String> {
        val shelves = shelfRepository.findAll()
        return shelves.filter { shelf -> shelf.quantity < shelf.reorderLevel }.map { shelf -> shelf.sku }
    }

    /** Lists one page of a warehouse's shelves for a recount. */
    fun listRecountPage(warehouseId: Long, pageNumber: Int): List<String> {
        val shelves = shelfRepository.findByWarehouseIdOrderById(warehouseId, PageRequest.of(pageNumber, RECOUNT_PAGE_SIZE))
        return shelves.map { shelf -> "${shelf.sku} ${shelf.quantity}" }
    }

    private companion object {
        const val RECOUNT_PAGE_SIZE = 100
    }
}

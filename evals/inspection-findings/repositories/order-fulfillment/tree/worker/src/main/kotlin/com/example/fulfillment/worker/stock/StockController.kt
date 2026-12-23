package com.example.fulfillment.worker.stock

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController

/** The stock pages of the warehouse screens. */
@RestController
class StockController(private val stockCounter: StockCounter) {

    @GetMapping("/stock/low")
    suspend fun getLowStock(): List<String> = withContext(Dispatchers.IO) { stockCounter.listLowStock() }

    @GetMapping("/warehouses/{warehouseId}/recount")
    suspend fun getRecountPage(@PathVariable warehouseId: Long, @RequestParam page: Int): List<String> =
        withContext(Dispatchers.IO) { stockCounter.listRecountPage(warehouseId, page) }
}

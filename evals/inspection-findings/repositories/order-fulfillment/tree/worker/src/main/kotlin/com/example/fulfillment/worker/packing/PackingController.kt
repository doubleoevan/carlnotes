package com.example.fulfillment.worker.packing

import jakarta.validation.Valid
import jakarta.validation.constraints.Size
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RestController

/** The lists on the screens of the packing tables. */
@RestController
class PackingController(private val packingListBuilder: PackingListBuilder) {

    /** The orders of one wave. */
    data class Wave(@field:Size(max = 50) val orderIds: List<Long>)

    @PostMapping("/waves/packing-lists")
    suspend fun getPackingLists(@Valid @RequestBody wave: Wave): List<PackingList> =
        withContext(Dispatchers.IO) { packingListBuilder.buildPackingLists(wave.orderIds) }

    @PostMapping("/waves/item-counts")
    suspend fun getItemCounts(@Valid @RequestBody wave: Wave): Map<String, Int> =
        withContext(Dispatchers.IO) { packingListBuilder.countWaveItems(wave.orderIds) }
}

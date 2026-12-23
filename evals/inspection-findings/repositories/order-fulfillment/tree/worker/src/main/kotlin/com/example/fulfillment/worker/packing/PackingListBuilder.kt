package com.example.fulfillment.worker.packing

import com.example.fulfillment.adapter.out.persistence.OrderRepository
import com.example.fulfillment.adapter.out.persistence.PackingOrderRepository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional

/** Builds the lists that the packers work from. */
@Service
class PackingListBuilder(
    private val packingOrderRepository: PackingOrderRepository,
    private val orderRepository: OrderRepository,
) {

    /** Builds a packing list for each order of a wave. */
    @Transactional(readOnly = true)
    fun buildPackingLists(orderIds: List<Long>): List<PackingList> {
        val orders = packingOrderRepository.findForPacking(orderIds)
        return orders.map { order ->
            PackingList(order.reference, order.lines.map { line -> PackedProduct(line.sku, line.quantity) })
        }
    }

    /** Counts the items that each order of a wave needs from the shelves. */
    @Transactional(readOnly = true)
    fun countWaveItems(orderIds: List<Long>): Map<String, Int> {
        val orders = orderRepository.findWithLines(orderIds)
        return orders.associate { order -> order.reference to order.lines.sumOf { line -> line.quantity } }
    }
}

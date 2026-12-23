package com.example.fulfillment.worker.packing

import com.example.fulfillment.adapter.out.persistence.OrderRepository
import com.example.fulfillment.domain.OrderStatus
import org.springframework.data.domain.Limit
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component

/** Starts the packing waves. */
@Component
class PackingWaveJob(private val orderRepository: OrderRepository, private val labelPrinter: LabelPrinter) {

    /** Prints the references of the oldest paid orders and marks the orders as packed. */
    @Scheduled(fixedDelayString = "PT1M")
    fun startWave() {
        val orders = orderRepository.findByStatusAndIdGreaterThanOrderById(OrderStatus.PAID, 0, Limit.of(WAVE_SIZE))
        if (orders.isEmpty()) {
            return
        }
        labelPrinter.printWave(orders.map { order -> order.reference })
        orderRepository.updateStatus(orders.map { order -> order.id }, OrderStatus.PACKED)
    }

    private companion object {
        const val WAVE_SIZE = 50
    }
}

package com.example.fulfillment.worker.packing

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

class PackingListTest {

    @Test
    fun `a packing list keeps the order of its products`() {
        val packingList = PackingList("FF-1", listOf(PackedProduct("mug", 2), PackedProduct("filter", 1)))
        assertThat(packingList.products.map { product -> product.sku }).containsExactly("mug", "filter")
    }
}

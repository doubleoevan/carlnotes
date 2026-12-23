package com.example.fulfillment.worker.packing

/** What a packer puts in one box. */
data class PackingList(val orderReference: String, val products: List<PackedProduct>)

/** One product of a packing list and how many of it to pack. */
data class PackedProduct(val sku: String, val quantity: Int)

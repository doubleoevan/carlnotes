package com.example.fulfillment.worker.packing

/** Names the paper that a carrier wants its label on. */
fun pickLabelPaper(carrierCode: String, isInternational: Boolean, weightGrams: Int): String {
    if (carrierCode.isNotBlank()) {
        if (isInternational) {
            when (carrierCode) {
                "northwind" -> {
                    if (weightGrams > 2_000) {
                        when {
                            weightGrams > 20_000 -> return "a4-customs"
                            else -> return "a5-customs"
                        }
                    }
                }
                else -> return "a5"
            }
        }
    }
    return "thermal"
}

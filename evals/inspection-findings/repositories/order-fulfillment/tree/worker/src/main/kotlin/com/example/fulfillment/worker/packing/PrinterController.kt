package com.example.fulfillment.worker.packing

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController

/** The printer page of the packing tables. */
@RestController
class PrinterController(private val labelPrinter: LabelPrinter) {

    /** Prints a test page on one printer. */
    @PostMapping("/printers/test-page")
    suspend fun printTestPage(@RequestParam printerName: String) {
        withContext(Dispatchers.IO) { labelPrinter.printOnPrinter(printerName, "Test page") }
    }

    /** Names the paper to load for a parcel. */
    @GetMapping("/printers/label-paper")
    suspend fun getLabelPaper(
        @RequestParam carrierCode: String,
        @RequestParam isInternational: Boolean,
        @RequestParam weightGrams: Int,
    ): String = pickLabelPaper(carrierCode, isInternational, weightGrams)
}

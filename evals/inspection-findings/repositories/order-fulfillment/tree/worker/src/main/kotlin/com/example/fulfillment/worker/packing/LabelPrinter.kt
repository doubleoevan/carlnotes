package com.example.fulfillment.worker.packing

import org.springframework.stereotype.Component

/** Sends the paper of a wave to the printer beside the packing tables. */
@Component
class LabelPrinter {

    /** Prints the references of a wave's orders on one page. */
    fun printWave(orderReferences: List<String>) {
        print(ProcessBuilder("lp", "-d", "packing-tables"), orderReferences.joinToString("\n"))
    }

    /** Prints one text on the printer that a packer names. */
    fun printOnPrinter(printerName: String, document: String) {
        print(ProcessBuilder("sh", "-c", "lp -d $printerName"), document)
    }

    private fun print(printCommand: ProcessBuilder, document: String) {
        val printProcess = printCommand.start()
        printProcess.outputStream.bufferedWriter().use { writer -> writer.write(document) }
        printProcess.waitFor()
    }
}

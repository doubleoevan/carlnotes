package com.example.fulfillment.adapter.in.web;

import com.example.fulfillment.application.OrderLookup;
import com.example.fulfillment.domain.Order;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/** The papers that go in the box with an order. */
@RestController
public class OrderDocumentController {

    private static final Path PACKING_SLIP_TEMPLATE = Path.of("templates/packing-slip.txt");
    private static final Path CUSTOMS_FOLDER = Path.of("/var/fulfillment/customs");

    private final OrderLookup orderLookup;

    public OrderDocumentController(OrderLookup orderLookup) {
        this.orderLookup = orderLookup;
    }

    /** Prints the packing slip of an order. */
    @GetMapping("/orders/{orderId}/packing-slip")
    public Mono<String> renderPackingSlip(@PathVariable Long orderId) throws IOException {
        String template = Files.readString(PACKING_SLIP_TEMPLATE);
        return orderLookup.findOrder(orderId).map(order -> fillTemplate(template, order));
    }

    /** Returns the customs form that the broker stored for an order. */
    @GetMapping("/orders/{orderId}/customs-form")
    public Mono<String> readCustomsForm(@PathVariable Long orderId) {
        return Mono.fromCallable(() -> Files.readString(CUSTOMS_FOLDER.resolve(orderId + ".xml")))
                .subscribeOn(Schedulers.boundedElastic());
    }

    /** Returns the note that a courier left, by its file name. */
    @GetMapping("/courier-notes/{fileName}")
    public Mono<String> readCourierNote(@PathVariable String fileName) {
        return Mono.fromCallable(() -> Files.readString(Path.of("/var/fulfillment/courier-notes/" + fileName)))
                .subscribeOn(Schedulers.boundedElastic());
    }

    private static String fillTemplate(String template, Order order) {
        return template.replace("{{reference}}", order.getReference())
                .replace("{{recipient}}", order.getRecipient())
                .replace("{{postcode}}", order.getPostcode());
    }
}

package com.example.fulfillment.adapter.in.web;

import com.example.fulfillment.adapter.out.persistence.OrderSearchAdapter;
import com.example.fulfillment.domain.Order;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/** The order search of the staff desk. */
@RestController
public class OrderSearchController {

    private final OrderSearchAdapter searchAdapter;

    public OrderSearchController(OrderSearchAdapter searchAdapter) {
        this.searchAdapter = searchAdapter;
    }

    /** An order as the search lists it. */
    public record OrderHit(Long orderId, String reference, String recipient) {

        private static OrderHit of(Order order) {
            return new OrderHit(order.getId(), order.getReference(), order.getRecipient());
        }
    }

    @GetMapping("/orders/by-recipient")
    public Mono<List<OrderHit>> findByRecipient(@RequestParam String recipient) {
        return Mono.fromCallable(() -> searchAdapter.findByRecipient(recipient).stream().map(OrderHit::of).toList())
                .subscribeOn(Schedulers.boundedElastic());
    }

    @GetMapping("/orders/by-reference")
    public Mono<List<OrderHit>> findByReference(@RequestParam String reference) {
        return Mono.fromCallable(() -> searchAdapter.findByReference(reference).stream().map(OrderHit::of).toList())
                .subscribeOn(Schedulers.boundedElastic());
    }
}

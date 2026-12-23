package com.example.fulfillment.application;

import com.example.fulfillment.adapter.out.persistence.OrderRepository;
import com.example.fulfillment.domain.Order;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/** Reads one order for a route. */
@Service
public class OrderLookup {

    private final OrderRepository orderRepository;

    public OrderLookup(OrderRepository orderRepository) {
        this.orderRepository = orderRepository;
    }

    /** Reads an order, or nothing if no order has the id. */
    public Mono<Order> findOrder(Long orderId) {
        return Mono.fromCallable(() -> orderRepository.findById(orderId))
                .subscribeOn(Schedulers.boundedElastic())
                .flatMap(Mono::justOrEmpty);
    }
}

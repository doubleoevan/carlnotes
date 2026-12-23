package com.example.fulfillment.adapter.out.persistence;

import com.example.fulfillment.application.ShippedOrder;
import com.example.fulfillment.domain.Order;
import com.example.fulfillment.domain.OrderStatus;
import java.util.List;
import org.springframework.data.domain.Limit;
import org.springframework.stereotype.Component;

/** Reads the shipped orders that the finance team exports. */
@Component
public class OrderExportAdapter {

    private static final int EXPORT_PAGE_SIZE = 500;

    private final OrderRepository orderRepository;

    public OrderExportAdapter(OrderRepository orderRepository) {
        this.orderRepository = orderRepository;
    }

    /** Reads every shipped order. */
    public List<ShippedOrder> readShippedOrders() {
        List<Order> orders = orderRepository.findByStatus(OrderStatus.SHIPPED);
        return orders.stream().map(OrderExportAdapter::toShippedOrder).toList();
    }

    /** Reads the page of shipped orders that follows an order. */
    public List<ShippedOrder> readShippedPage(Long afterOrderId) {
        List<Order> orders = orderRepository.findByStatusAndIdGreaterThanOrderById(
                OrderStatus.SHIPPED, afterOrderId, Limit.of(EXPORT_PAGE_SIZE));
        return orders.stream().map(OrderExportAdapter::toShippedOrder).toList();
    }

    private static ShippedOrder toShippedOrder(Order order) {
        return new ShippedOrder(order.getId(), order.getReference(), order.getTotalCents(), order.getPlacedAt());
    }
}

package com.example.fulfillment.application;

import com.example.fulfillment.adapter.out.persistence.OrderRepository;
import com.example.fulfillment.domain.Order;
import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Builds the reports that a warehouse prints before its carriers arrive. */
@Service
public class DispatchReportService {

    private final OrderRepository orderRepository;

    public DispatchReportService(OrderRepository orderRepository) {
        this.orderRepository = orderRepository;
    }

    /** Lists a warehouse's newest orders with the number of products in each. */
    @Transactional(readOnly = true)
    public List<DispatchRow> buildWarehouseReport(Long warehouseId) {
        List<Order> orders = orderRepository.findTop200ByWarehouseIdOrderByPlacedAtDesc(warehouseId);
        List<DispatchRow> rows = new ArrayList<>();
        for (Order order : orders) {
            rows.add(new DispatchRow(order.getReference(), order.getPostcode(), order.getLines().size()));
        }
        return rows;
    }

    /** Lists the orders of one collection with the number of products in each. */
    @Transactional(readOnly = true)
    public List<DispatchRow> buildCollectionReport(List<Long> orderIds) {
        List<DispatchRow> rows = new ArrayList<>();
        for (Order order : orderRepository.findWithLines(orderIds)) {
            rows.add(new DispatchRow(order.getReference(), order.getPostcode(), order.getLines().size()));
        }
        return rows;
    }
}

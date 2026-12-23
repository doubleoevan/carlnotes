package com.example.fulfillment.adapter.in.web;

import com.example.fulfillment.adapter.out.persistence.OrderExportAdapter;
import com.example.fulfillment.application.DispatchReportService;
import com.example.fulfillment.application.DispatchRow;
import com.example.fulfillment.application.ShippedOrder;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/** The reports and exports that the shop's staff open. */
@RestController
public class DispatchReportController {

    private final DispatchReportService reportService;
    private final OrderExportAdapter exportAdapter;

    public DispatchReportController(DispatchReportService reportService, OrderExportAdapter exportAdapter) {
        this.reportService = reportService;
        this.exportAdapter = exportAdapter;
    }

    /** The orders that a carrier collects in one visit. */
    public record CollectionRequest(@Size(max = 100) List<Long> orderIds) {}

    @GetMapping("/warehouses/{warehouseId}/dispatch-report")
    public Mono<List<DispatchRow>> getWarehouseReport(@PathVariable Long warehouseId) {
        return Mono.fromCallable(() -> reportService.buildWarehouseReport(warehouseId))
                .subscribeOn(Schedulers.boundedElastic());
    }

    @PostMapping("/collections/dispatch-report")
    public Mono<List<DispatchRow>> getCollectionReport(@Valid @RequestBody CollectionRequest request) {
        return Mono.fromCallable(() -> reportService.buildCollectionReport(request.orderIds()))
                .subscribeOn(Schedulers.boundedElastic());
    }

    @GetMapping("/exports/shipped-orders")
    public Mono<List<ShippedOrder>> getShippedOrders() {
        return Mono.fromCallable(exportAdapter::readShippedOrders).subscribeOn(Schedulers.boundedElastic());
    }

    @GetMapping("/exports/shipped-orders/page")
    public Mono<List<ShippedOrder>> getShippedPage(@RequestParam(defaultValue = "0") Long after) {
        return Mono.fromCallable(() -> exportAdapter.readShippedPage(after)).subscribeOn(Schedulers.boundedElastic());
    }
}

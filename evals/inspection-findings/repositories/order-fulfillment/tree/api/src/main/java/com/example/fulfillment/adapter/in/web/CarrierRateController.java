package com.example.fulfillment.adapter.in.web;

import com.example.fulfillment.application.CarrierRateService;
import com.example.fulfillment.application.CarrierRates;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/** The buttons that refresh the carriers' prices. */
@RestController
public class CarrierRateController {

    private final CarrierRateService rateService;

    public CarrierRateController(CarrierRateService rateService) {
        this.rateService = rateService;
    }

    /** The carrier accounts whose prices to refresh. */
    public record RefreshRequest(List<Long> accountIds) {}

    /** The express accounts whose prices to refresh. */
    public record ExpressRefreshRequest(@Size(max = 100) List<Long> accountIds) {}

    @PostMapping("/carrier-rates/refresh")
    public Mono<List<CarrierRates>> refreshAccountRates(@RequestBody RefreshRequest request) {
        return Mono.fromCallable(() -> rateService.refreshAccountRates(request.accountIds()))
                .subscribeOn(Schedulers.boundedElastic());
    }

    @PostMapping("/carrier-rates/refresh-express")
    public Mono<List<CarrierRates>> refreshExpressRates(@Valid @RequestBody ExpressRefreshRequest request) {
        return Mono.fromCallable(() -> rateService.refreshExpressRates(request.accountIds()))
                .subscribeOn(Schedulers.boundedElastic());
    }
}

package com.example.fulfillment.application;

import com.example.fulfillment.domain.CarrierAccount;
import java.time.Duration;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/** Asks the rate gateway for the prices of a carrier account. */
@Component
public class CarrierRateClient {

    private static final Duration READ_TIMEOUT = Duration.ofSeconds(5);

    private final RestClient restClient;

    public CarrierRateClient() {
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory();
        requestFactory.setReadTimeout(READ_TIMEOUT);
        this.restClient = RestClient.builder().requestFactory(requestFactory).build();
    }

    /** Reads the current prices of an account. */
    public CarrierRates readRates(CarrierAccount account) {
        return restClient
                .get()
                .uri(
                        "https://rates.internal/carriers/{carrierCode}/accounts/{accountNumber}",
                        account.getCarrierCode(),
                        account.getAccountNumber())
                .retrieve()
                .body(CarrierRates.class);
    }
}

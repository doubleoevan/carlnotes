package com.example.fulfillment.application;

import com.example.fulfillment.adapter.out.persistence.CarrierAccountRepository;
import com.example.fulfillment.domain.CarrierAccount;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.springframework.stereotype.Service;

/** Refreshes the prices that the carriers quote. */
@Service
public class CarrierRateService {

    private static final int EXPRESS_CONCURRENCY = 8;

    private final CarrierAccountRepository accountRepository;
    private final CarrierRateClient rateClient;
    private final ExecutorService refreshExecutor = Executors.newVirtualThreadPerTaskExecutor();
    private final ExecutorService expressExecutor = Executors.newFixedThreadPool(EXPRESS_CONCURRENCY);

    public CarrierRateService(CarrierAccountRepository accountRepository, CarrierRateClient rateClient) {
        this.accountRepository = accountRepository;
        this.rateClient = rateClient;
    }

    /** Asks the carriers for the prices of every given account. */
    public List<CarrierRates> refreshAccountRates(List<Long> accountIds) {
        List<CarrierAccount> accounts = accountRepository.findAllById(accountIds);
        List<CompletableFuture<CarrierRates>> refreshes = accounts.stream()
                .map(account -> CompletableFuture.supplyAsync(() -> rateClient.readRates(account), refreshExecutor))
                .toList();
        return refreshes.stream().map(CompletableFuture::join).toList();
    }

    /** Asks the express carriers for the prices of the given accounts, a few at a time. */
    public List<CarrierRates> refreshExpressRates(List<Long> accountIds) {
        List<CarrierAccount> accounts = accountRepository.findAllById(accountIds);
        List<CompletableFuture<CarrierRates>> refreshes = accounts.stream()
                .map(account -> CompletableFuture.supplyAsync(() -> rateClient.readRates(account), expressExecutor))
                .toList();
        return refreshes.stream().map(CompletableFuture::join).toList();
    }
}

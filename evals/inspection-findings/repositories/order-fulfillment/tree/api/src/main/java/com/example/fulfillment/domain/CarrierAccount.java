package com.example.fulfillment.domain;

import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/** A merchant's own account with one carrier. */
@Entity
@Table(name = "carrier_accounts")
public class CarrierAccount {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private Long merchantId;
    private String carrierCode;
    private String accountNumber;

    protected CarrierAccount() {}

    public Long getId() {
        return id;
    }

    public Long getMerchantId() {
        return merchantId;
    }

    public String getCarrierCode() {
        return carrierCode;
    }

    public String getAccountNumber() {
        return accountNumber;
    }
}

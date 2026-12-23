package com.example.fulfillment.application;

import java.util.List;

/** The prices that a carrier quotes for one merchant's account. */
public record CarrierRates(String carrierCode, List<WeightBand> weightBands) {

    /** The price of a parcel up to a weight. */
    public record WeightBand(int maxWeightGrams, long priceCents) {}
}

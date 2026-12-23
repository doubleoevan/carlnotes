package com.example.fulfillment.application;

import java.util.List;

/** The price picker that the API used before the rate gateway chose a carrier. */
public class LegacyRatePicker {

    /** Picks the lowest price for a weight. */
    public Long pickLowestPrice(List<CarrierRates> carrierRates, int weightGrams, boolean isExpress) {
        Long lowestPrice = null;
        for (CarrierRates rates : carrierRates) {
            if (isExpress == rates.carrierCode().endsWith("-express")) {
                for (CarrierRates.WeightBand weightBand : rates.weightBands()) {
                    if (weightBand.maxWeightGrams() >= weightGrams) {
                        if (lowestPrice == null || weightBand.priceCents() < lowestPrice) {
                            lowestPrice = weightBand.priceCents();
                        }
                    }
                }
            }
        }
        return lowestPrice;
    }
}

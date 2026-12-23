//! The rate picker that the worker ran before the store held the carriers' rates.

/// One carrier's prices by weight band.
pub struct RateCard {
    pub carrier: String,
    pub is_active: bool,
    pub bands: Vec<RateBand>,
}

/// The price of parcels up to a weight.
pub struct RateBand {
    pub max_weight_grams: u32,
    pub price_cents: u32,
}

/// Picks the cheapest active price for a weight.
pub fn pick_cheapest_price(rate_cards: &[RateCard], weight_grams: u32) -> Option<u32> {
    let mut cheapest_price = None;
    for rate_card in rate_cards {
        if rate_card.is_active {
            for band in &rate_card.bands {
                if band.max_weight_grams >= weight_grams {
                    match cheapest_price {
                        Some(price) if price <= band.price_cents => {}
                        _ => cheapest_price = Some(band.price_cents),
                    }
                }
            }
        }
    }
    cheapest_price
}

/// Counts the carriers that take parcels.
pub fn count_active_carriers(rate_cards: &[RateCard]) -> usize {
    rate_cards
        .iter()
        .filter(|rate_card| rate_card.is_active)
        .count()
}

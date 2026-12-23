package com.example.fulfillment.application;

import java.time.Instant;

/** A shipped order as the finance export lists it. */
public record ShippedOrder(Long orderId, String reference, long totalCents, Instant placedAt) {}

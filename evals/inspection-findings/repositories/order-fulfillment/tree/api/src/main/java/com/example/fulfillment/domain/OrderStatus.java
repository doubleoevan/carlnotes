package com.example.fulfillment.domain;

/** Where an order is on its way to the carrier. */
public enum OrderStatus {
    PAID,
    HELD,
    PACKED,
    SHIPPED
}

package com.example.fulfillment.application;

/** An order in a dispatch report with the number of products in its box. */
public record DispatchRow(String reference, String postcode, int productCount) {}

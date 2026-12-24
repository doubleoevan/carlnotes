<?php

namespace App\Services;

use App\Models\Cook;
use App\Queries\OrderQueries;

class SalesReport
{
    public function __construct(
        private readonly OrderQueries $orderQueries,
        private readonly PayoutCalculator $payoutCalculator,
    ) {}

    /**
     * Builds one row for each of the cook's latest orders.
     */
    public function buildSalesRows(Cook $cook): array
    {
        $rows = [];
        foreach ($this->orderQueries->latestForCook($cook) as $order) {
            $rows[] = [
                'number' => $order->id,
                'bundle' => $order->bundle->title,
                'total' => format_cents($order->total_cents),
                'share' => $this->payoutCalculator->toCookShare($order->total_cents, $cook->is_premium, $order->is_refunded),
            ];
        }

        return $rows;
    }

    /**
     * Builds one row for each order that the cook still has to ship.
     */
    public function buildShippingRows(Cook $cook): array
    {
        $rows = [];
        foreach ($this->orderQueries->openForCook($cook) as $order) {
            $rows[] = [
                'number' => $order->id,
                'buyer' => $order->buyer->name,
                'bundle' => $order->bundle->title,
            ];
        }

        return $rows;
    }
}

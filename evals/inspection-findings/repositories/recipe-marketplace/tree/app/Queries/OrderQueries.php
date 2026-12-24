<?php

namespace App\Queries;

use App\Enums\OrderStatus;
use App\Models\Cook;
use App\Models\Order;
use Illuminate\Database\Eloquent\Collection;

class OrderQueries
{
    private const REPORT_ROWS = 200;

    /**
     * Lists the latest orders of a cook.
     *
     * @return Collection<int, Order>
     */
    public function latestForCook(Cook $cook): Collection
    {
        return Order::query()
            ->whereBelongsTo($cook)
            ->latest('id')
            ->limit(self::REPORT_ROWS)
            ->get();
    }

    /**
     * Lists the oldest orders that a cook still has to ship, with their buyers and bundles.
     *
     * @return Collection<int, Order>
     */
    public function openForCook(Cook $cook): Collection
    {
        return Order::with(['buyer', 'bundle'])
            ->whereBelongsTo($cook)
            ->where('status', OrderStatus::Paid)
            ->oldest('id')
            ->limit(self::REPORT_ROWS)
            ->get();
    }

    /**
     * Counts the orders that a cook still has to ship.
     */
    public function countOpen(Cook $cook): int
    {
        return Order::whereBelongsTo($cook)->where('status', OrderStatus::Paid)->count();
    }
}

<?php

namespace App\Services;

use App\Enums\OrderStatus;
use App\Models\Order;
use Illuminate\Support\Collection;
use League\Csv\Writer;

class OrderExport
{
    private const PAGE_ROWS = 1000;

    /**
     * Writes every paid order as one line of a CSV file.
     */
    public function writePaidOrders(): string
    {
        $orders = Order::where('status', OrderStatus::Paid)
            ->orderBy('id')
            ->get();

        return $this->toCsv($orders);
    }

    /**
     * Writes the next page of the paid orders after an order's number.
     */
    public function writePaidPage(int $afterId): string
    {
        $orders = Order::where('status', OrderStatus::Paid)
            ->where('id', '>', $afterId)
            ->orderBy('id')
            ->limit(self::PAGE_ROWS)
            ->get();

        return $this->toCsv($orders);
    }

    private function toCsv(Collection $orders): string
    {
        $csv = Writer::createFromString();
        $csv->insertOne(['number', 'total', 'date']);
        foreach ($orders as $order) {
            $csv->insertOne([$order->id, format_cents($order->total_cents), $order->created_at]);
        }

        return $csv->toString();
    }
}

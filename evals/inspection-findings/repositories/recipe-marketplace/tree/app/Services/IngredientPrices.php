<?php

namespace App\Services;

use App\Models\Supplier;
use Illuminate\Http\Client\Pool;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Http;

class IngredientPrices
{
    private const PRIORITY_CONCURRENCY = 5;

    /**
     * Reads the current prices of every given supplier.
     *
     * @param  array<int, int>  $supplierIds
     */
    public function refreshSuppliers(array $supplierIds): void
    {
        $suppliers = Supplier::findMany($supplierIds, ['id', 'price_url']);
        $responses = Http::pool(fn (Pool $pool) => $suppliers->map(
            fn (Supplier $supplier) => $pool->as((string) $supplier->id)->timeout(10)->get($supplier->price_url)
        )->all());

        $this->savePrices($suppliers->pluck('id'), $responses);
    }

    /**
     * Reads the current prices of the given suppliers, a few at a time.
     *
     * @param  array<int, int>  $supplierIds
     */
    public function refreshPrioritySuppliers(array $supplierIds): void
    {
        $priceUrls = Supplier::whereKey($supplierIds)->pluck('price_url', 'id');
        $this->savePrices($priceUrls->keys(), Http::pool(
            function (Pool $pool) use ($priceUrls): void {
                foreach ($priceUrls as $supplierId => $priceUrl) {
                    $pool->as((string) $supplierId)->timeout(10)->get($priceUrl);
                }
            },
            concurrency: self::PRIORITY_CONCURRENCY,
        ));
    }

    private function savePrices(Collection $supplierIds, array $responses): void
    {
        $rows = $supplierIds->map(fn (int $supplierId) => [
            'id' => $supplierId,
            'prices' => json_encode($responses[$supplierId]->json('prices', [])),
        ]);

        Supplier::query()->upsert($rows->all(), 'id', ['prices']);
    }
}

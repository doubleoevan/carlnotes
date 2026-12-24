<?php

namespace App\Jobs;

use App\Services\IngredientPrices;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;

class RefreshIngredientPrices implements ShouldQueue
{
    use Queueable;

    /**
     * @param  array<int, int>  $supplierIds
     */
    public function __construct(private readonly array $supplierIds, private readonly bool $isPriority)
    {
        $this->onQueue('slow');
    }

    public function handle(IngredientPrices $ingredientPrices): void
    {
        if ($this->isPriority) {
            $ingredientPrices->refreshPrioritySuppliers($this->supplierIds);

            return;
        }

        $ingredientPrices->refreshSuppliers($this->supplierIds);
    }
}

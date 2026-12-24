<?php

namespace App\Services;

use App\Models\Cook;
use App\Queries\OrderQueries;

class KitchenBoard
{
    private const BOARD_COOKS = 100;

    public function __construct(private readonly OrderQueries $orderQueries) {}

    /**
     * Builds one row for each cook of a city with the number of orders to ship.
     */
    public function buildOrderRows(string $city): array
    {
        $rows = [];
        foreach (Cook::where('city', $city)->limit(self::BOARD_COOKS)->get() as $cook) {
            $rows[] = ['cook' => $cook->name, 'open' => $this->orderQueries->countOpen($cook)];
        }

        return $rows;
    }

    /**
     * Builds one row for each cook of a city with the number of recipes.
     */
    public function buildRecipeRows(string $city): array
    {
        $rows = [];
        foreach (Cook::where('city', $city)->withCount('recipes')->limit(self::BOARD_COOKS)->get() as $cook) {
            $rows[] = ['cook' => $cook->name, 'recipes' => $cook->recipes_count];
        }

        return $rows;
    }
}

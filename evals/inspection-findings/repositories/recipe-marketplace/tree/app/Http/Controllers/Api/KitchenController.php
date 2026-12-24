<?php

namespace App\Http\Controllers\Api;

use App\Services\KitchenBoard;
use Illuminate\Http\JsonResponse;

class KitchenController
{
    public function show(string $city, KitchenBoard $kitchenBoard): JsonResponse
    {
        return response()->json([
            'orders' => $kitchenBoard->buildOrderRows($city),
            'recipes' => $kitchenBoard->buildRecipeRows($city),
        ]);
    }
}

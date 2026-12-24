<?php

namespace App\Http\Controllers\Api;

use App\Jobs\CheckWebhook;
use App\Jobs\RefreshIngredientPrices;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class SupplierController
{
    public function refreshPrices(Request $request): JsonResponse
    {
        RefreshIngredientPrices::dispatch($request->array('supplier_ids'), $request->boolean('priority'));

        return response()->json(['status' => 'queued'], 202);
    }

    public function checkWebhook(Request $request): JsonResponse
    {
        CheckWebhook::dispatch($request->input('url'), $request->user()->id);

        return response()->json(['status' => 'queued'], 202);
    }
}

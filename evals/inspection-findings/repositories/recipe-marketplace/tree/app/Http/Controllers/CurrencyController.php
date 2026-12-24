<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Cache;

class CurrencyController
{
    private const RATES_URL = 'https://rates.example.com/latest.json';

    public function show(string $currency): JsonResponse
    {
        $rates = json_decode(file_get_contents(self::RATES_URL), true);

        return response()->json(['currency' => $currency, 'rate' => $rates[$currency] ?? null]);
    }

    public function preview(string $currency): JsonResponse
    {
        $rates = Cache::get('currency-rates', []);

        return response()->json(['currency' => $currency, 'rate' => $rates[$currency] ?? null]);
    }
}

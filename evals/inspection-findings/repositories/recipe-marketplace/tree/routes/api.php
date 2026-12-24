<?php

use App\Http\Controllers\Api\BundleController;
use App\Http\Controllers\Api\ExportController;
use App\Http\Controllers\Api\KitchenController;
use App\Http\Controllers\Api\OrderController;
use App\Http\Controllers\Api\RecipeController;
use App\Http\Controllers\Api\SupplierController;
use Illuminate\Support\Facades\Route;

Route::middleware('auth:sanctum')->group(function () {
    Route::get('/orders', [OrderController::class, 'index']);
    Route::get('/orders/{order}', [OrderController::class, 'show']);
    Route::get('/bundles', [BundleController::class, 'index']);
    Route::get('/kitchens/{city}', [KitchenController::class, 'show']);
    Route::get('/cooks/{cook}/recipes', [RecipeController::class, 'index']);
    Route::post('/recipes/{recipe}/photo', [RecipeController::class, 'resizePhoto']);
    Route::get('/exports/orders', [ExportController::class, 'orders'])->can('export-orders');
    Route::get('/exports/orders/{afterId}', [ExportController::class, 'page'])->can('export-orders');
    Route::post('/suppliers/prices', [SupplierController::class, 'refreshPrices']);
    Route::post('/suppliers/webhook', [SupplierController::class, 'checkWebhook']);
});

<?php

use App\Http\Controllers\CurrencyController;
use App\Http\Controllers\OrderPageController;
use App\Http\Controllers\RecipePageController;
use App\Http\Controllers\SalesReportController;
use Illuminate\Support\Facades\Route;

Route::view('/', 'welcome');
Route::get('/recipes', [RecipePageController::class, 'index'])->name('recipes.index');
Route::get('/recipes/{recipe:slug}', [RecipePageController::class, 'show'])->name('recipes.show');
Route::get('/currencies/{currency}', [CurrencyController::class, 'show']);
Route::get('/currencies/{currency}/preview', [CurrencyController::class, 'preview']);

Route::middleware('auth')->group(function () {
    Route::get('/orders', [OrderPageController::class, 'index'])->name('orders.index');
    Route::post('/orders/{order}/ship', [OrderPageController::class, 'ship'])->name('orders.ship');
    Route::post('/orders/{order}/cancel', [OrderPageController::class, 'cancel'])->name('orders.cancel');
    Route::get('/cooks/{cook}/report', [SalesReportController::class, 'show'])->can('view', 'cook');
});

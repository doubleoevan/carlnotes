<?php

namespace App\Http\Controllers;

use App\Enums\OrderStatus;
use App\Jobs\NotifyKitchen;
use App\Models\Order;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Http;
use Illuminate\View\View;

class OrderPageController
{
    public function index(Request $request): View
    {
        $orders = $request->user()->orders()->with(['cook', 'bundle'])->latest('id')->paginate(25);

        return view('orders.index', ['orders' => $orders]);
    }

    public function ship(Order $order): RedirectResponse
    {
        Gate::authorize('ship', $order);
        $order->update(['status' => OrderStatus::Shipped]);

        Http::timeout(20)->post(config('services.kitchen_chat.url'), [
            'order' => $order->id,
            'text' => 'The order is on its way.',
        ]);

        return to_route('orders.index');
    }

    public function cancel(Order $order): RedirectResponse
    {
        Gate::authorize('cancel', $order);
        $order->update(['status' => OrderStatus::Cancelled]);

        NotifyKitchen::dispatch($order, 'The buyer cancelled the order.');

        return to_route('orders.index');
    }
}

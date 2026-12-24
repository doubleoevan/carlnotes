<?php

namespace App\Jobs;

use App\Models\Order;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Http;

class NotifyKitchen implements ShouldQueue
{
    use Queueable;

    public function __construct(private readonly Order $order, private readonly string $message) {}

    public function handle(): void
    {
        Http::timeout(10)->post(config('services.kitchen_chat.url'), [
            'order' => $this->order->id,
            'text' => $this->message,
        ])->throw();
    }
}

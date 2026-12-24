<?php

namespace App\Jobs;

use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

class CheckWebhook implements ShouldQueue
{
    use Queueable;

    public function __construct(private readonly string $url, private readonly int $userId) {}

    public function handle(): void
    {
        $status = Http::timeout(5)->get($this->url)->status();
        Cache::put("webhook-status:{$this->userId}", $status, now()->addHour());

        Http::timeout(5)->get('https://status.example.com/ping');
    }
}

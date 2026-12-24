<?php

namespace App\Http\Controllers\Api;

use App\Services\OrderExport;
use Illuminate\Http\Response;

class ExportController
{
    public function __construct(private readonly OrderExport $orderExport) {}

    public function orders(): Response
    {
        return $this->toCsvResponse($this->orderExport->writePaidOrders());
    }

    public function page(int $afterId): Response
    {
        return $this->toCsvResponse($this->orderExport->writePaidPage($afterId));
    }

    private function toCsvResponse(string $csv): Response
    {
        return response($csv, headers: ['Content-Type' => 'text/csv']);
    }
}

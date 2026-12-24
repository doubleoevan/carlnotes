<?php

namespace App\Http\Controllers;

use App\Facades\Reviews;
use App\Models\Cook;
use App\Services\SalesReport;
use Illuminate\View\View;

class SalesReportController
{
    public function show(Cook $cook, SalesReport $salesReport): View
    {
        return view('cooks.report', [
            'cook' => $cook,
            'salesRows' => $salesReport->buildSalesRows($cook),
            'shippingRows' => $salesReport->buildShippingRows($cook),
            'stars' => Reviews::countStars(),
            'reviews' => Reviews::listLatest(),
        ]);
    }
}

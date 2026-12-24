<?php

if (! function_exists('format_cents')) {
    /**
     * Formats an amount in cents as euros.
     */
    function format_cents(int $cents): string
    {
        return '€'.number_format($cents / 100, 2);
    }
}

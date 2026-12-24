<?php

namespace Tests\Unit;

use PHPUnit\Framework\TestCase;

class MoneyTest extends TestCase
{
    public function test_it_formats_cents(): void
    {
        $this->assertSame('€12.50', format_cents(1250));
    }
}

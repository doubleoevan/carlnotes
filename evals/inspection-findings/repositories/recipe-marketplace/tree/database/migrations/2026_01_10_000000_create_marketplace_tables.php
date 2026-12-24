<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('cooks', function (Blueprint $table) {
            $table->id();
            $table->string('name');
            $table->string('city')->index();
            $table->boolean('is_premium')->default(false);
            $table->timestamps();
        });

        Schema::create('recipes', function (Blueprint $table) {
            $table->id();
            $table->foreignId('cook_id')->constrained();
            $table->string('slug')->unique();
            $table->string('title');
            $table->text('notes')->nullable();
            $table->timestamp('created_at')->index();
            $table->timestamp('updated_at');
        });

        Schema::create('reviews', function (Blueprint $table) {
            $table->id();
            $table->foreignId('recipe_id')->constrained();
            $table->unsignedTinyInteger('stars');
            $table->text('body');
            $table->timestamp('created_at')->index();
            $table->timestamp('updated_at');
        });

        Schema::create('bundles', function (Blueprint $table) {
            $table->id();
            $table->foreignId('cook_id')->constrained();
            $table->string('title');
            $table->unsignedInteger('price_cents');
            $table->timestamps();
        });

        Schema::create('orders', function (Blueprint $table) {
            $table->id();
            $table->foreignId('buyer_id')->constrained('users');
            $table->foreignId('cook_id')->constrained();
            $table->foreignId('bundle_id')->constrained();
            $table->unsignedInteger('total_cents');
            $table->boolean('is_refunded')->default(false);
            $table->string('status');
            $table->timestamps();
            $table->index(['status', 'id']);
        });

        Schema::create('suppliers', function (Blueprint $table) {
            $table->id();
            $table->string('name');
            $table->string('price_url');
            $table->json('prices')->nullable();
            $table->timestamps();
        });
    }
};

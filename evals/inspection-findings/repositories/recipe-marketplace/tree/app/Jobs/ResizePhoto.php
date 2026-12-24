<?php

namespace App\Jobs;

use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Facades\Storage;

class ResizePhoto implements ShouldQueue
{
    use Queueable;

    public function __construct(
        private readonly int $recipeId,
        private readonly string $photoName,
        private readonly string $size,
    ) {
        $this->onQueue('slow');
    }

    public function handle(): void
    {
        $photo = Storage::disk('uploads')->get($this->photoName);
        Storage::disk('photos')->put("{$this->recipeId}.jpg", $photo);

        $photoShell = Process::path(storage_path('app/photos'));
        $photoShell->run("magick {$this->recipeId}.jpg -resize {$this->size} {$this->recipeId}-small.jpg")->throw();
        $photoShell->run('find . -name "*.tmp" -mmin +60 -delete')->throw();
    }
}

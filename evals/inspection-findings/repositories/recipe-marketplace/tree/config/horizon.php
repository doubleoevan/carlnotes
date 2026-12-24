<?php

return [
    'use' => 'default',

    // the seconds that a job of each queue may wait before Horizon mails the team
    'waits' => [
        'redis:default' => 60,
        'redis:slow' => 1800,
    ],

    // a slow job never takes a worker from the default queue
    'defaults' => [
        'default' => [
            'connection' => 'redis',
            'queue' => ['default'],
            'maxProcesses' => 10,
            'tries' => 3,
            'timeout' => 60,
        ],
        'slow' => [
            'connection' => 'redis',
            'queue' => ['slow'],
            'maxProcesses' => 2,
            'tries' => 3,
            'timeout' => 300,
        ],
    ],

    'environments' => [
        'production' => ['default' => [], 'slow' => []],
    ],
];

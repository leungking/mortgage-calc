<?php

use Illuminate\Database\Schema\Builder;

/**
 * 1.3.0: provident-fund rates split first/second home, values from the
 * Shenzhen housing fund centre page (first 2.1/2.6, second 2.525/3.075).
 * Seed rows are corrected; admin-entered rows are left untouched.
 */
return [
    'up' => function (Builder $schema) {
        if (! $schema->hasTable('hooey_mortgage_rate_feed')) {
            return;
        }
        $connection = $schema->getConnection();
        $seed = [
            'gjj_first_5y' => 2.1, 'gjj_first_over5y' => 2.6,
            'gjj_second_5y' => 2.525, 'gjj_second_over5y' => 3.075,
            'gjj_5y' => 2.1, 'gjj_over5y' => 2.6,
        ];
        foreach ($seed as $key => $value) {
            $connection->table('hooey_mortgage_rate_feed')
                ->where('rate_key', $key)->where('source', 'seed-default')
                ->update(['rate_value' => $value]);
            $connection->table('hooey_mortgage_rate_feed')->insertOrIgnore([
                'rate_key' => $key,
                'rate_value' => $value,
                'effective_date' => '2025-05-08',
                'fetched_at' => date('Y-m-d H:i:s'),
                'source' => '深圳市住房公积金管理中心',
            ]);
        }
    },
    'down' => function (Builder $schema) {
        // No rollback: restoring stale seed rates would misprice plans.
    },
];

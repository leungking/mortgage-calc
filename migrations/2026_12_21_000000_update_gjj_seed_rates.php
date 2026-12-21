<?php

use Illuminate\Database\Schema\Builder;

/**
 * 1.2.0: provident-fund first-home rates were cut on 2025-05-08
 * (5y and under 2.35%, over 5y 2.85%). Update only rows still holding
 * the old seed defaults; admin-entered rates are left untouched.
 */
return [
    'up' => function (Builder $schema) {
        if (! $schema->hasTable('hooey_mortgage_rate_feed')) {
            return;
        }
        $connection = $schema->getConnection();
        $connection->table('hooey_mortgage_rate_feed')
            ->where('rate_key', 'gjj_5y')->where('source', 'seed-default')
            ->update(['rate_value' => 2.35]);
        $connection->table('hooey_mortgage_rate_feed')
            ->where('rate_key', 'gjj_over5y')->where('source', 'seed-default')
            ->update(['rate_value' => 2.85]);
    },
    'down' => function (Builder $schema) {
        // No rollback: restoring stale seed rates would misprice plans.
    },
];

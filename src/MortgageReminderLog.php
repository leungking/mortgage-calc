<?php

namespace Hooey\MortgageCalc;

use Flarum\Database\AbstractModel;

/** One row per reminder actually sent; unique(plan_id, repay_date, threshold_days) is the anti-duplicate guard. */
class MortgageReminderLog extends AbstractModel
{
    protected $table = 'hooey_mortgage_reminder_logs';

    public $timestamps = true;

    protected $fillable = [
        'plan_id', 'user_id', 'repay_date', 'period_n', 'threshold_days',
    ];
}

<?php

use Flarum\Extend;
use Hooey\MortgageCalc\Api\Controllers\MortgageConversionController;
use Hooey\MortgageCalc\Api\Controllers\MortgageEarlyRepayController;
use Hooey\MortgageCalc\Api\Controllers\MortgagePlanController;
use Hooey\MortgageCalc\Api\Controllers\MortgageRateChangeController;
use Hooey\MortgageCalc\Api\Controllers\MortgageRateFeedController;
use Hooey\MortgageCalc\Api\Controllers\MortgageSettingsController;
use Hooey\MortgageCalc\Console\MortgageReminderCommand;
use Hooey\MortgageCalc\Console\MortgageReminderSchedule;
use Hooey\MortgageCalc\MortgageRateFeed;
use Hooey\MortgageCalc\MortgageReminderPolicy;
use Hooey\MortgageCalc\Notification\MortgageRepaymentDueBlueprint;
use Hooey\MortgageCalc\MortgageSchedule;

return [
    (new Extend\Frontend('forum'))
        ->js(__DIR__.'/js/dist/forum.js')
        ->route('/mortgage', 'hooey.mortgage'),

    (new Extend\Frontend('admin'))
        ->js(__DIR__.'/js/dist/admin.js'),

    (new Extend\Locales(__DIR__.'/locale')),

    (new Extend\Settings())
        ->default('hooey-mortgage-calc.provident_cap', (string) MortgageSchedule::DEFAULT_PROVIDENT_CAP)
        ->default('hooey-mortgage-calc.quota_balance_multiple', '16')
        ->default('hooey-mortgage-calc.quota_cap_single', '700000')
        ->default('hooey-mortgage-calc.quota_cap_joint', '1300000')
        ->default('hooey-mortgage-calc.quota_uplift_first', '60')
        ->default('hooey-mortgage-calc.quota_uplift_new_family', '50')
        ->default('hooey-mortgage-calc.quota_uplift_multi_child', '70')
        ->default('hooey-mortgage-calc.quota_uplift_affordable', '40')
        ->default('hooey-mortgage-calc.quota_no_withdraw_uplift', '10')
        ->default('hooey-mortgage-calc.quota_repayment_ratio', '50')
        // Repayment reminders: in-site only, default 7 and 1 days
        // before each repayment date, one notification each.
        ->default('hooey-mortgage-calc.reminder_enabled', '1')
        ->default('hooey-mortgage-calc.reminder_days', MortgageReminderPolicy::DEFAULT_DAYS)
        ->serializeToForum('hooeyMortgageReminderEnabled', 'hooey-mortgage-calc.reminder_enabled', 'boolval')
        ->serializeToForum('hooeyMortgageReminderDays', 'hooey-mortgage-calc.reminder_days')
        ->serializeToForum('hooeyMortgageProvidentCap', 'hooey-mortgage-calc.provident_cap')
        ->serializeToForum('hooeyMortgageQuota_balance_multiple', 'hooey-mortgage-calc.quota_balance_multiple', 'floatval')
        ->serializeToForum('hooeyMortgageQuota_cap_single', 'hooey-mortgage-calc.quota_cap_single', 'floatval')
        ->serializeToForum('hooeyMortgageQuota_cap_joint', 'hooey-mortgage-calc.quota_cap_joint', 'floatval')
        ->serializeToForum('hooeyMortgageQuota_uplift_first', 'hooey-mortgage-calc.quota_uplift_first', 'floatval')
        ->serializeToForum('hooeyMortgageQuota_uplift_new_family', 'hooey-mortgage-calc.quota_uplift_new_family', 'floatval')
        ->serializeToForum('hooeyMortgageQuota_uplift_multi_child', 'hooey-mortgage-calc.quota_uplift_multi_child', 'floatval')
        ->serializeToForum('hooeyMortgageQuota_uplift_affordable', 'hooey-mortgage-calc.quota_uplift_affordable', 'floatval')
        ->serializeToForum('hooeyMortgageQuota_no_withdraw_uplift', 'hooey-mortgage-calc.quota_no_withdraw_uplift', 'floatval')
        ->serializeToForum('hooeyMortgageQuota_repayment_ratio', 'hooey-mortgage-calc.quota_repayment_ratio', 'floatval')
        // Current reference rates (admin-maintained feed) for the
        // calculator prefill, guests included; guarded so a missing
        // table can never break forum payloads.
        ->serializeToForum('hooeyMortgageRates', 'hooey-mortgage-calc.provident_cap', function () {
            try {
                return MortgageRateFeed::latest();
            } catch (\Throwable $e) {
                return null;
            }
        }),

    (new Extend\Routes('api'))
        ->get('/hooey/mortgages', 'hooey.mortgages.index', MortgagePlanController::class)
        ->post('/hooey/mortgages', 'hooey.mortgages.store', MortgagePlanController::class)
        ->get('/hooey/mortgages/{id}', 'hooey.mortgages.show', MortgagePlanController::class)
        ->patch('/hooey/mortgages/{id}', 'hooey.mortgages.update', MortgagePlanController::class)
        ->delete('/hooey/mortgages/{id}', 'hooey.mortgages.destroy', MortgagePlanController::class)
        ->post('/hooey/mortgages/{id}/early-repays', 'hooey.mortgages.early-repays.store', MortgageEarlyRepayController::class)
        ->delete('/hooey/mortgages/{id}/early-repays/{eid}', 'hooey.mortgages.early-repays.destroy', MortgageEarlyRepayController::class)
        ->post('/hooey/mortgages/{id}/conversions', 'hooey.mortgages.conversions.store', MortgageConversionController::class)
        ->delete('/hooey/mortgages/{id}/conversions/{cid}', 'hooey.mortgages.conversions.destroy', MortgageConversionController::class)
        ->post('/hooey/mortgages/{id}/rate-changes', 'hooey.mortgages.rate-changes.store', MortgageRateChangeController::class)
        ->delete('/hooey/mortgages/{id}/rate-changes/{rid}', 'hooey.mortgages.rate-changes.destroy', MortgageRateChangeController::class)
        ->get('/hooey/mortgage-rates', 'hooey.mortgage-rates.index', MortgageRateFeedController::class)
        ->post('/hooey/admin/mortgage-rates', 'hooey.admin.mortgage-rates.store', MortgageRateFeedController::class)
        ->get('/hooey/admin/mortgage-settings', 'hooey.admin.mortgage-settings', MortgageSettingsController::class)
        ->patch('/hooey/admin/mortgage-settings', 'hooey.admin.mortgage-settings.update', MortgageSettingsController::class),
    // Alert only (no email): the toggle on /mortgage and the one in
    // notification settings are the same preference
    // (notify_mortgageRepaymentDue_alert, default on).
    (new Extend\Notification())
        ->type(MortgageRepaymentDueBlueprint::class, ['alert']),

    // Daily 09:00 Asia/Shanghai via the host's schedule:run cron.
    (new Extend\Console())
        ->command(MortgageReminderCommand::class)
        ->schedule(MortgageReminderCommand::class, MortgageReminderSchedule::class),

    // Migrations in this extension's migrations/ directory are picked up
    // automatically by Flarum 2.x (Extension::hasMigrations); no extender
    // exists for them. The rate-feed unique(rate_key, effective_date)
    // index already exists in the original migration, so no new
    // migration is needed for idempotent seeding / admin upserts.
];

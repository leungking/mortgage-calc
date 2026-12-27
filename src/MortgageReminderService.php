<?php

namespace Hooey\MortgageCalc;

use DateTimeImmutable;
use DateTimeZone;
use Flarum\Notification\NotificationSyncer;
use Flarum\Settings\SettingsRepositoryInterface;
use Flarum\User\User;
use Hooey\MortgageCalc\Notification\MortgageRepaymentDueBlueprint;

/**
 * Sends in-site repayment reminders for every saved plan whose next
 * repayment falls inside a configured threshold window (default:
 * 7 days and 1 day before, one notification each).
 *
 * Guards against duplicates / bombardment:
 * - at most one reminder per plan per run (most urgent bucket only);
 * - a dedupe log row unique(plan, repay_date, threshold) is claimed
 *   with insertOrIgnore before sending, so overlapping or repeated
 *   runs cannot re-send the same bucket;
 * - users who turned the notification off (mortgage page toggle or
 *   notification settings, same preference) are skipped without a
 *   log row, so re-enabling inside the window still gets a catch-up;
 * - alert only, never email.
 */
class MortgageReminderService
{
    public function __construct(
        protected SettingsRepositoryInterface $settings,
        protected NotificationSyncer $notifications
    ) {
    }

    public function enabled(): bool
    {
        return (string) $this->settings->get('hooey-mortgage-calc.reminder_enabled', '1') !== '0';
    }

    /** @return int[] thresholds desc, e.g. [7, 1] */
    public function thresholds(): array
    {
        $days = MortgageReminderPolicy::parseDays(
            (string) $this->settings->get('hooey-mortgage-calc.reminder_days', MortgageReminderPolicy::DEFAULT_DAYS)
        );

        return $days ?: MortgageReminderPolicy::parseDays(MortgageReminderPolicy::DEFAULT_DAYS);
    }

    /**
     * @param string|null $today Y-m-d override (testing; command guards real sends)
     * @return array{checked:int,due:int,sent:int,would_send:int,skipped_opt_out:int,skipped_duplicate:int,disabled:bool,details:array}
     */
    public function run(?string $today = null, bool $dryRun = false, ?int $onlyUserId = null): array
    {
        $stats = [
            'checked' => 0, 'due' => 0, 'sent' => 0, 'would_send' => 0,
            'skipped_opt_out' => 0, 'skipped_duplicate' => 0,
            'disabled' => false, 'details' => [],
        ];
        if (!$this->enabled()) {
            $stats['disabled'] = true;
            return $stats;
        }
        $today = $today ?: (new DateTimeImmutable('now', new DateTimeZone('Asia/Shanghai')))->format('Y-m-d');
        $thresholds = $this->thresholds();
        $maxDays = max($thresholds);

        $query = MortgagePlan::whereNotNull('first_repayment_date')->orderBy('id');
        if ($onlyUserId !== null) {
            $query->where('user_id', $onlyUserId);
        }

        foreach ($query->get() as $plan) {
            $stats['checked']++;
            $next = $this->nextPeriod($plan, $today);
            if (!$next) {
                continue;
            }
            $daysUntil = (int) ((strtotime($next['date']) - strtotime($today)) / 86400);
            if ($daysUntil < 0 || $daysUntil > $maxDays) {
                continue;
            }
            $bucket = MortgageReminderPolicy::bucketFor($daysUntil, $thresholds);
            if ($bucket === null) {
                continue;
            }
            $stats['due']++;
            $detail = [
                'plan_id' => (int) $plan->id,
                'user_id' => (int) $plan->user_id,
                'date' => $next['date'],
                'period_n' => (int) $next['n'],
                'days_until' => $daysUntil,
                'threshold' => $bucket,
            ];

            $owner = User::find($plan->user_id);
            if (!$owner || !$owner->shouldAlert(MortgageRepaymentDueBlueprint::getType())) {
                $stats['skipped_opt_out']++;
                $detail['action'] = 'skipped_opt_out';
                $stats['details'][] = $detail;
                continue;
            }

            $already = MortgageReminderLog::where('plan_id', $plan->id)
                ->where('repay_date', $next['date'])
                ->where('threshold_days', $bucket)
                ->exists();
            if ($already) {
                $stats['skipped_duplicate']++;
                $detail['action'] = 'skipped_duplicate';
                $stats['details'][] = $detail;
                continue;
            }

            if ($dryRun) {
                $stats['would_send']++;
                $detail['action'] = 'would_send';
                $stats['details'][] = $detail;
                continue;
            }

            // Claim the dedupe row first; only the claimer sends.
            $now = date('Y-m-d H:i:s');
            $claimed = MortgageReminderLog::query()->insertOrIgnore([
                'plan_id' => (int) $plan->id,
                'user_id' => (int) $plan->user_id,
                'repay_date' => $next['date'],
                'period_n' => (int) $next['n'],
                'threshold_days' => $bucket,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
            if (!$claimed) {
                $stats['skipped_duplicate']++;
                $detail['action'] = 'skipped_duplicate';
                $stats['details'][] = $detail;
                continue;
            }

            try {
                $this->notifications->sync(new MortgageRepaymentDueBlueprint($owner, [
                    'plan_id' => (int) $plan->id,
                    'date' => $next['date'],
                    'period_n' => (int) $next['n'],
                    'payment' => round((float) $next['payment'], 2),
                    'days_until' => $daysUntil,
                    'threshold' => $bucket,
                ]), [$owner]);
            } catch (\Throwable $e) {
                // Release the claim so the next daily run can retry.
                MortgageReminderLog::where('plan_id', $plan->id)
                    ->where('repay_date', $next['date'])
                    ->where('threshold_days', $bucket)
                    ->delete();
                throw $e;
            }
            $stats['sent']++;
            $detail['action'] = 'sent';
            $stats['details'][] = $detail;
        }

        return $stats;
    }

    /** Next unpaid period on/after $today from the full schedule (early repay / conversions / rate changes included). */
    private function nextPeriod(MortgagePlan $plan, string $today): ?array
    {
        $planArr = [
            'id' => (int) $plan->id,
            'user_id' => (int) $plan->user_id,
            'residence_id' => $plan->residence_id !== null ? (int) $plan->residence_id : null,
            'name' => $plan->name,
            'loan_mode' => $plan->loan_mode,
            'total_price' => (float) $plan->total_price,
            'down_payment_ratio' => (float) $plan->down_payment_ratio,
            'loan_total' => (float) $plan->loan_total,
            'commercial_amount' => (float) $plan->commercial_amount,
            'commercial_rate' => (float) $plan->commercial_rate,
            'commercial_float' => (bool) $plan->commercial_float,
            'commercial_spread_bp' => (int) $plan->commercial_spread_bp,
            'gjj_amount' => (float) $plan->gjj_amount,
            'gjj_rate' => (float) $plan->gjj_rate,
            'gjj_float' => (bool) $plan->gjj_float,
            'term_months' => (int) $plan->term_months,
            'method' => $plan->method,
            'first_repayment_date' => $plan->first_repayment_date ? substr((string) $plan->first_repayment_date, 0, 10) : null,
        ];
        $dateStr = fn ($v) => $v === null || $v === '' ? null : substr((string) $v, 0, 10);
        $early = MortgageEarlyRepay::where('plan_id', $plan->id)->orderBy('repay_date')->orderBy('id')->get()
            ->map(fn ($e) => ['id' => (int) $e->id, 'repay_date' => $dateStr($e->repay_date), 'amount' => (float) $e->amount, 'mode' => $e->mode])->all();
        $convs = MortgageConversion::where('plan_id', $plan->id)->orderBy('convert_date')->orderBy('id')->get()
            ->map(fn ($c) => ['id' => (int) $c->id, 'convert_date' => $dateStr($c->convert_date), 'amount' => (float) $c->amount, 'gjj_rate' => (float) $c->gjj_rate])->all();
        $rates = MortgageRateChange::where('plan_id', $plan->id)->orderBy('effective_date')->orderBy('id')->get()
            ->map(fn ($r) => ['id' => (int) $r->id, 'part_key' => $r->part_key, 'effective_date' => $dateStr($r->effective_date), 'new_rate' => (float) $r->new_rate, 'is_auto' => (bool) $r->is_auto])->all();

        $sched = MortgageSchedule::buildSchedule($planArr, $early, $convs, $rates);
        foreach ($sched['periods'] as $per) {
            if ($per['date'] && $per['date'] >= $today && $per['payment'] > 0) {
                return $per;
            }
        }

        return null;
    }
}

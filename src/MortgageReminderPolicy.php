<?php

namespace Hooey\MortgageCalc;

/**
 * Pure reminder-threshold logic (no DB), unit-tested in tests/run.php.
 *
 * Default thresholds are 7 and 1 days before the repayment date: one
 * in-site notification at each. A run that happens inside a window
 * (e.g. the feature was just enabled 6 days before repayment, or a
 * daily run was missed) sends a single catch-up for the most urgent
 * applicable threshold instead of one per missed threshold, so users
 * are never bombarded. The dedupe log key is (plan, repay_date,
 * threshold), so the 7-day and 1-day reminders are distinct rows.
 */
final class MortgageReminderPolicy
{
    public const DEFAULT_DAYS = '7,1';

    /** Parse an admin setting like "7,1" into sorted unique ints 0..30 (desc). */
    public static function parseDays(?string $value): array
    {
        $days = [];
        foreach (explode(',', (string) $value) as $part) {
            $part = trim($part);
            if ($part === '' || !preg_match('/^\d+$/', $part)) {
                continue;
            }
            $n = (int) $part;
            if ($n >= 0 && $n <= 30) {
                $days[$n] = $n;
            }
        }
        $days = array_values($days);
        rsort($days);

        return $days;
    }

    /**
     * Threshold bucket to send for a repayment $daysUntil days away,
     * or null when no reminder is due yet / already past.
     * 8+ days with [7,1] => null; 7..2 => 7; 1..0 => 1.
     */
    public static function bucketFor(int $daysUntil, array $thresholds): ?int
    {
        if ($daysUntil < 0) {
            return null;
        }
        $applicable = array_filter($thresholds, fn ($t) => $daysUntil <= $t);
        if (!$applicable) {
            return null;
        }

        return min($applicable);
    }
}

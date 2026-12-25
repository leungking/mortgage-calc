<?php

namespace Hooey\MortgageCalc;

use Carbon\Carbon;
use Flarum\Database\AbstractModel;

class MortgageRateFeed extends AbstractModel
{
    protected $table = 'hooey_mortgage_rate_feed';

    public $timestamps = false;

    protected $fillable = ['rate_key', 'rate_value', 'effective_date', 'fetched_at', 'source'];

    public static function keys(): array
    {
        return [
            'lpr_5y' => 'LPR 5年期',
            'sz_commercial' => '深圳商贷',
            'gjj_first_5y' => '公积金首套5年及以下',
            'gjj_first_over5y' => '公积金首套5年以上',
            'gjj_second_5y' => '公积金二套5年及以下',
            'gjj_second_over5y' => '公积金二套5年以上',
            'gjj_5y' => '公积金首套5年及以下（旧键）',
            'gjj_over5y' => '公积金首套5年以上（旧键）',
        ];
    }

    public static function defaultValues(): array
    {
        return [
            'lpr_5y' => 3.50,
            'sz_commercial' => 3.05,
            'gjj_first_5y' => 2.1,
            'gjj_first_over5y' => 2.6,
            'gjj_second_5y' => 2.525,
            'gjj_second_over5y' => 3.075,
            'gjj_5y' => 2.1,
            'gjj_over5y' => 2.6,
        ];
    }

    /**
     * Seed any missing reference rates.
     *
     * No write at all when every key already has a row (the normal GET
     * path). When seeding is needed, insertOrIgnore relies on the
     * unique(rate_key, effective_date) index from the original
     * migration, so concurrent first reads cannot duplicate a seed row.
     */
    public static function ensureDefaults(): void
    {
        $existing = static::query()
            ->whereIn('rate_key', array_keys(static::defaultValues()))
            ->pluck('rate_key')
            ->all();

        $missing = array_diff_key(static::defaultValues(), array_flip($existing));

        if (!$missing) {
            return;
        }

        $today = Carbon::today()->toDateString();
        $now = Carbon::now()->toDateTimeString();
        $rows = [];

        foreach ($missing as $key => $value) {
            $rows[] = [
                'rate_key' => $key,
                'rate_value' => $value,
                'effective_date' => $today,
                'fetched_at' => $now,
                'source' => 'seed-default',
            ];
        }

        static::query()->insertOrIgnore($rows);
    }

    /**
     * Latest value per key in force today. Future-dated rows are stored
     * but do not apply until their effective date.
     */
    private static ?array $latestCache = null;

    public static function latest(): array
    {
        if (static::$latestCache !== null) {
            return static::$latestCache;
        }
        static::ensureDefaults();

        $today = Carbon::today()->toDateString();
        $out = [];

        foreach (static::keys() as $key => $label) {
            $rows = static::where('rate_key', $key)
                ->where('effective_date', '<=', $today)
                ->get()
                ->map(function ($row) {
                    return [
                        'id' => (int) $row->id,
                        'rate_value' => (float) $row->rate_value,
                        'effective_date' => substr((string) $row->effective_date, 0, 10),
                        'source' => (string) $row->source,
                    ];
                })
                ->all();

            $row = MortgageSchedule::selectRateAsOf($rows, $today);

            $out[$key] = $row ? [
                'label' => $label,
                'rate' => (float) $row['rate_value'],
                'effective_date' => $row['effective_date'],
                'source' => $row['source'],
            ] : ['label' => $label, 'rate' => null, 'effective_date' => null, 'source' => null];
        }

        return static::$latestCache = $out;
    }

    public static function latestRate(string $key): ?float
    {
        $all = static::latest();

        return isset($all[$key]) && $all[$key]['rate'] !== null ? (float) $all[$key]['rate'] : null;
    }
}

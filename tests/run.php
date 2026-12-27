<?php
// Plain-PHP tests, no framework/database: php tests/run.php
require __DIR__ . '/../src/MortgageValidationException.php';
require __DIR__ . '/../src/MortgageSchedule.php';
require __DIR__ . '/../src/MortgageReminderPolicy.php';

use Hooey\MortgageCalc\MortgageSchedule;
use Hooey\MortgageCalc\MortgageReminderPolicy;

$fail = 0;
function check(string $name, bool $ok, string $detail = ''): void
{
    global $fail;
    echo ($ok ? "PASS" : "FAIL") . "  $name" . ($detail !== '' ? "  ($detail)" : '') . "\n";
    if (!$ok) {
        $fail++;
    }
}
function eq(string $name, $got, $want): void
{
    check($name, abs((float) $got - (float) $want) < 0.005, "got=$got want=$want");
}

$plan = [
    'loan_mode' => 'commercial', 'commercial_amount' => 100000, 'commercial_rate' => 0,
    'gjj_amount' => 0, 'gjj_rate' => 0, 'term_months' => 10,
    'method' => 'equal_installment', 'first_repayment_date' => '2027-01-01',
];

// Worked example (early-repayment summary bug): 100000, 0%, 10 months,
// 30000 extra after month 2, reduce_payment. Monthly 10000; after m2
// remaining 80000, extra 30000 -> 50000 over 8 months = 6250/month.
// Total principal must be the full 100000 (buggy code reported 70000).
$s = MortgageSchedule::buildSchedule($plan, [
    ['repay_date' => '2027-02-01', 'amount' => 30000, 'mode' => 'reduce_payment'],
]);
eq('early-repay total_principal includes extra', $s['total_principal'], 100000);
eq('early-repay total_payment includes extra', $s['total_payment'], 100000);
eq('early-repay total_extra', $s['total_extra'], 30000);
eq('cum_principal at extra month', $s['periods'][1]['cum_principal'], 50000);
eq('cum_total at extra month', $s['periods'][1]['cum_total'], 50000);
eq('payment after reduce_payment', $s['periods'][2]['payment'], 6250);
check('schedule fully repaid', end($s['periods'])['remaining'] == 0.0);

// Shorten-term with interest: principal still fully counted, interest saved.
$plan2 = array_merge($plan, ['commercial_amount' => 360000, 'commercial_rate' => 3.6, 'term_months' => 360, 'first_repayment_date' => '2027-01-01']);
$base = MortgageSchedule::buildSchedule($plan2);
$short = MortgageSchedule::buildSchedule($plan2, [
    ['repay_date' => '2027-06-01', 'amount' => 100000, 'mode' => 'shorten_term'],
]);
eq('shorten-term total_principal', $short['total_principal'], 360000);
check('shorten-term saves interest', $short['total_interest'] < $base['total_interest'],
    "short={$short['total_interest']} base={$base['total_interest']}");
check('shorten-term ends earlier', $short['count'] < $base['count'], "count={$short['count']} vs {$base['count']}");
eq('total_payment = principal + interest', $short['total_payment'], $short['total_principal'] + $short['total_interest']);

// Equal principal sanity: 120000, 12%/yr, 12 months. Slice 10000,
// first interest 1200, decline 100, total interest 7800.
$ep = MortgageSchedule::buildSchedule(array_merge($plan, [
    'commercial_amount' => 120000, 'commercial_rate' => 12, 'term_months' => 12, 'method' => 'equal_principal',
]));
eq('equal-principal first payment', $ep['periods'][0]['payment'], 11200);
eq('equal-principal monthly decline', $ep['periods'][0]['payment'] - $ep['periods'][1]['payment'], 100);
eq('equal-principal total interest', $ep['total_interest'], 7800);
eq('equal-principal total payment', $ep['total_payment'], 127800);

// Annuity sanity: 100000, 12%/yr, 12 months -> 8884.88/month.
eq('annuity monthly payment', MortgageSchedule::monthlyPayment(100000, 12, 'equal_installment', 12), 8884.88);
$an = MortgageSchedule::buildSchedule(array_merge($plan, [
    'commercial_amount' => 100000, 'commercial_rate' => 12, 'term_months' => 12,
]));
eq('annuity total principal', $an['total_principal'], 100000);
check('annuity total interest ~6618', $an['total_interest'] > 6600 && $an['total_interest'] < 6640, "interest={$an['total_interest']}");
check('annuity interest < equal-principal-style front load check', $an['periods'][0]['interest'] == 1000.0);

// Combined loan: blank fund amount defaults to cap; cap configurable.
$v = MortgageSchedule::normalize(['loan_mode' => 'combined', 'loan_total' => 1000000, 'term_months' => 240]);
eq('combined default cap 700000', $v['gjj_amount'], 700000);
$v2 = MortgageSchedule::normalize(['loan_mode' => 'combined', 'loan_total' => 1000000, 'term_months' => 240], null, 500000);
eq('combined configured cap 500000', $v2['gjj_amount'], 500000);
eq('combined commercial remainder', $v2['commercial_amount'], 500000);
$v3 = MortgageSchedule::normalize(['loan_mode' => 'combined', 'loan_total' => 1000000, 'gjj_amount' => 800000, 'term_months' => 240], null, 500000);
eq('explicit fund amount not clamped', $v3['gjj_amount'], 800000);

// Rate effective-date selection: future rows never apply early.
$rows = [
    ['id' => 1, 'rate_value' => 3.5, 'effective_date' => '2026-01-01'],
    ['id' => 2, 'rate_value' => 3.0, 'effective_date' => '2027-01-01'],
    ['id' => 3, 'rate_value' => 3.2, 'effective_date' => '2026-06-01'],
];
eq('rate as of 2026-12-21 ignores future', MortgageSchedule::selectRateAsOf($rows, '2026-12-21')['rate_value'], 3.2);
eq('rate as of 2027-01-01 uses new', MortgageSchedule::selectRateAsOf($rows, '2027-01-01')['rate_value'], 3.0);
check('rate before all rows is null', MortgageSchedule::selectRateAsOf($rows, '2025-01-01') === null);
$tie = [
    ['id' => 4, 'rate_value' => 3.1, 'effective_date' => '2026-06-01'],
    ['id' => 5, 'rate_value' => 3.3, 'effective_date' => '2026-06-01'],
];
eq('same-date tie: highest id wins', MortgageSchedule::selectRateAsOf($tie, '2026-12-21')['rate_value'], 3.3);

// Provident quota trial (Shenzhen rules) + first/second rates.
$q = MortgageSchedule::providentQuota(['balance' => 50000, 'first_home' => true]);
eq('quota by balance 50000x16', $q['quota'], 800000);
eq('quota cap first-home uplift', $q['by_cap'], 1120000);
$q2 = MortgageSchedule::providentQuota(['balance' => 300000, 'contribution_base' => 20000, 'joint' => true, 'first_home' => true, 'multi_child' => true, 'affordable' => true, 'term_months' => 360, 'rate' => 2.6]);
eq('quota uplift stacks to 170', $q2['uplift_percent'], 170);
eq('quota joint cap 3510000', $q2['by_cap'], 3510000);
check('quota repayment cap binds', $q2['quota'] === $q2['by_repayment'] && $q2['quota'] < $q2['by_cap']);
eq('first-home short rate 2.1', MortgageSchedule::defaultRates(60)['gjj'], 2.1);
eq('second-home long rate 3.075', MortgageSchedule::defaultRates(360, 'second')['gjj'], 3.075);

// Reminder thresholds: 7 and 1 days before, catch-up picks one bucket.
check('parse days 7,1', MortgageReminderPolicy::parseDays('7,1') === [7, 1]);
check('parse days dedupe/sort/clamp', MortgageReminderPolicy::parseDays('1, 7,7,99,-1,x') === [7, 1]);
check('parse days empty', MortgageReminderPolicy::parseDays('') === []);
check('bucket 8 days none', MortgageReminderPolicy::bucketFor(8, [7, 1]) === null);
check('bucket 7 days is 7', MortgageReminderPolicy::bucketFor(7, [7, 1]) === 7);
check('bucket 6 days catch-up is 7', MortgageReminderPolicy::bucketFor(6, [7, 1]) === 7);
check('bucket 2 days is 7', MortgageReminderPolicy::bucketFor(2, [7, 1]) === 7);
check('bucket 1 day is 1', MortgageReminderPolicy::bucketFor(1, [7, 1]) === 1);
check('bucket due day is 1 (single catch-up)', MortgageReminderPolicy::bucketFor(0, [7, 1]) === 1);
check('bucket past none', MortgageReminderPolicy::bucketFor(-1, [7, 1]) === null);

echo $fail === 0 ? "\nALL PASS\n" : "\n$fail FAILURES\n";
exit($fail === 0 ? 0 : 1);

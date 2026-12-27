<?php

namespace Hooey\MortgageCalc\Console;

use Hooey\MortgageCalc\MortgageReminderService;
use Illuminate\Console\Command;

/**
 * Daily repayment reminders, scheduled 09:00 Asia/Shanghai via
 * Extend\Console (the host cron already runs `flarum schedule:run`
 * every minute). Manual use:
 *   php flarum mortgage:remind --dry-run
 *   php flarum mortgage:remind --user=<id> --date=YYYY-MM-DD  (test one user)
 * A simulated --date without --dry-run/--user is refused so a test
 * can never send early reminders to everyone / burn dedupe buckets.
 */
class MortgageReminderCommand extends Command
{
    protected $signature = 'mortgage:remind {--dry-run} {--user=} {--date=}';
    protected $description = 'Send in-site mortgage repayment reminders (default 7 and 1 days before)';

    public function __construct(private MortgageReminderService $service)
    {
        parent::__construct();
    }

    public function handle(): int
    {
        $dryRun = (bool) $this->option('dry-run');
        $user = $this->option('user');
        $onlyUserId = $user !== null && $user !== '' ? (int) $user : null;
        $date = $this->option('date');
        $date = $date !== null && $date !== '' ? (string) $date : null;

        if ($date !== null && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) {
            $this->error('--date must be YYYY-MM-DD');
            return 1;
        }
        if ($date !== null && !$dryRun && $onlyUserId === null) {
            $this->error('Refusing simulated --date for all users without --dry-run (use --user for a single-user test).');
            return 1;
        }

        $stats = $this->service->run($date, $dryRun, $onlyUserId);
        foreach ($stats['details'] as $d) {
            $this->line(sprintf(
                '%s plan=%d user=%d date=%s period=%d days_until=%d threshold=%d',
                $d['action'], $d['plan_id'], $d['user_id'], $d['date'],
                $d['period_n'], $d['days_until'], $d['threshold']
            ));
        }
        $this->info(sprintf(
            'checked=%d due=%d sent=%d would_send=%d skipped_opt_out=%d skipped_duplicate=%d disabled=%s thresholds=%s',
            $stats['checked'], $stats['due'], $stats['sent'], $stats['would_send'],
            $stats['skipped_opt_out'], $stats['skipped_duplicate'],
            $stats['disabled'] ? 'yes' : 'no',
            implode(',', $this->service->thresholds())
        ));

        return 0;
    }
}

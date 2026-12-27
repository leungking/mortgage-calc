<?php

namespace Hooey\MortgageCalc\Console;

use Illuminate\Console\Scheduling\Event;

/** Daily 09:00 Asia/Shanghai; dedupe log makes any extra run harmless. */
class MortgageReminderSchedule
{
    public function __invoke(Event $event): void
    {
        $event->dailyAt('09:00')
            ->timezone('Asia/Shanghai')
            ->withoutOverlapping();
    }
}

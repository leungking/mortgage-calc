<?php

namespace Hooey\MortgageCalc\Notification;

use Flarum\Database\AbstractModel;
use Flarum\Notification\AlertableInterface;
use Flarum\Notification\Blueprint\BlueprintInterface;
use Flarum\User\User;

/**
 * In-site (alert-only, no email) repayment reminder sent to the plan
 * owner. Subject is the owner user rather than the plan model: users
 * are an already-registered API type, so no new API resource exposing
 * loan fields is needed; plan/period/amount ride in the notification
 * data, which only the owner ever receives. The data also makes each
 * (plan, date, threshold) blueprint distinct for core dedupe.
 */
class MortgageRepaymentDueBlueprint implements BlueprintInterface, AlertableInterface
{
    public function __construct(
        public User $owner,
        public array $data
    ) {
    }

    public function getSubject(): ?AbstractModel
    {
        return $this->owner;
    }

    public function getFromUser(): ?User
    {
        return null;
    }

    public function getData(): mixed
    {
        return $this->data;
    }

    public static function getType(): string
    {
        return 'mortgageRepaymentDue';
    }

    public static function getSubjectModel(): string
    {
        return User::class;
    }
}

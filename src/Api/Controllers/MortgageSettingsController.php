<?php

namespace Hooey\MortgageCalc\Api\Controllers;

use Flarum\Settings\SettingsRepositoryInterface;
use Hooey\MortgageCalc\MortgageReminderPolicy;
use Laminas\Diactoros\Response\JsonResponse;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use Psr\Http\Server\RequestHandlerInterface;

/** Admin settings for the mortgage calculator (provident cap). */
class MortgageSettingsController implements RequestHandlerInterface
{
    use MortgageApiHelper;

    /** Quota-trial parameters => [min, max], admin-configurable. */
    public const QUOTA_PARAMS = [
        'balance_multiple' => [0, 100], 'cap_single' => [0, 100000000],
        'cap_joint' => [0, 100000000], 'uplift_first' => [0, 500],
        'uplift_new_family' => [0, 500], 'uplift_multi_child' => [0, 500],
        'uplift_affordable' => [0, 500], 'no_withdraw_uplift' => [0, 500],
        'repayment_ratio' => [0, 100],
    ];

    public function __construct(protected SettingsRepositoryInterface $settings)
    {
    }

    public function handle(ServerRequestInterface $request): ResponseInterface
    {
        $this->assertAdmin($request);
        $method = strtoupper($request->getMethod());

        if ($method === 'GET') {
            return $this->show();
        }

        if ($method === 'PATCH') {
            $input = $this->body($request);

            foreach (self::QUOTA_PARAMS as $key => [$min, $max]) {
                if (! array_key_exists('quota_'.$key, $input)) {
                    continue;
                }
                $value = (float) $input['quota_'.$key];
                if ($value < $min || $value > $max) {
                    return $this->error('额度试算参数超出范围：'.$key, 422);
                }
                $this->settings->set('hooey-mortgage-calc.quota_'.$key, (string) $value);
            }

            if (array_key_exists('reminder_enabled', $input)) {
                $this->settings->set('hooey-mortgage-calc.reminder_enabled', !empty($input['reminder_enabled']) ? '1' : '0');
            }

            if (array_key_exists('reminder_days', $input)) {
                $days = MortgageReminderPolicy::parseDays((string) $input['reminder_days']);
                if (!$days) {
                    return $this->error('提醒天数须为 0–30 的整数，多个用逗号分隔，如 7,1。', 422);
                }
                $this->settings->set('hooey-mortgage-calc.reminder_days', implode(',', $days));
            }

            if (array_key_exists('provident_cap', $input)) {
                $cap = round((float) $input['provident_cap'], 2);

                if ($cap <= 0 || $cap > 100000000) {
                    return $this->error('公积金上限须为正数。', 422);
                }

                $this->settings->set('hooey-mortgage-calc.provident_cap', (string) $cap);
            }

            return $this->show();
        }

        return $this->error('Unsupported method.', 405);
    }

    private function show(): ResponseInterface
    {
        $data = [
            'provident_cap' => $this->providentCap($this->settings),
            'reminder_enabled' => (string) $this->settings->get('hooey-mortgage-calc.reminder_enabled', '1') !== '0',
            'reminder_days' => implode(',', MortgageReminderPolicy::parseDays(
                (string) $this->settings->get('hooey-mortgage-calc.reminder_days', MortgageReminderPolicy::DEFAULT_DAYS)
            ) ?: MortgageReminderPolicy::parseDays(MortgageReminderPolicy::DEFAULT_DAYS)),
        ];
        foreach (self::QUOTA_PARAMS as $key => $range) {
            $data['quota_'.$key] = (float) $this->settings->get('hooey-mortgage-calc.quota_'.$key);
        }

        return new JsonResponse(['data' => $data]);
    }
}

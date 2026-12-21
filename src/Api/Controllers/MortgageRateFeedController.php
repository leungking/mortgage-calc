<?php

namespace Hooey\MortgageCalc\Api\Controllers;

use Carbon\Carbon;
use Flarum\Settings\SettingsRepositoryInterface;
use Hooey\MortgageCalc\MortgageRateFeed;
use Laminas\Diactoros\Response\JsonResponse;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use Psr\Http\Server\RequestHandlerInterface;

/**
 * Reference rates: GET latest in-force values (any logged-in user),
 * POST /hooey/admin/mortgage-rates adds/updates a feed row (admin only).
 * A future effective_date is allowed and applies only from that date.
 */
class MortgageRateFeedController implements RequestHandlerInterface
{
    use MortgageApiHelper;

    public function __construct(protected SettingsRepositoryInterface $settings)
    {
    }

    public function handle(ServerRequestInterface $request): ResponseInterface
    {
        $method = strtoupper($request->getMethod());

        if ($method === 'GET') {
            $this->actor($request);
            $data = MortgageRateFeed::latest();
            $data['provident_cap'] = $this->providentCap($this->settings);

            return new JsonResponse(['data' => $data]);
        }

        if ($method === 'POST') {
            return $this->store($request);
        }

        return $this->error('Unsupported method.', 405);
    }

    private function store(ServerRequestInterface $request): ResponseInterface
    {
        $this->assertAdmin($request);

        $input = $this->body($request);
        $key = trim((string) ($input['rate_key'] ?? ''));
        $rate = round((float) ($input['rate_value'] ?? -1), 3);
        $date = trim((string) ($input['effective_date'] ?? ''));
        $source = mb_substr(trim((string) ($input['source'] ?? '')), 0, 200, 'UTF-8');

        if (!isset(MortgageRateFeed::keys()[$key])) {
            return $this->error('利率类型有误。', 422);
        }

        if ($rate < 0 || $rate > 20) {
            return $this->error('利率超出范围（0–20）。', 422);
        }

        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) {
            return $this->error('生效日期格式有误（YYYY-MM-DD）。', 422);
        }

        [$y, $m, $d] = array_map('intval', explode('-', $date));
        if (!checkdate($m, $d, $y)) {
            return $this->error('生效日期不是有效日期。', 422);
        }

        if ($source === '') {
            return $this->error('请填写来源说明。', 422);
        }

        // Unique (rate_key, effective_date): re-posting the same date
        // corrects that row instead of duplicating it.
        $row = MortgageRateFeed::updateOrCreate(
            ['rate_key' => $key, 'effective_date' => $date],
            ['rate_value' => $rate, 'fetched_at' => Carbon::now(), 'source' => $source]
        );

        return new JsonResponse(['data' => [
            'id' => (int) $row->id,
            'rate_key' => $key,
            'label' => MortgageRateFeed::keys()[$key],
            'rate' => (float) $row->rate_value,
            'effective_date' => $date,
            'source' => $source,
            'in_force' => $date <= Carbon::today()->toDateString(),
        ]], $row->wasRecentlyCreated ? 201 : 200);
    }
}

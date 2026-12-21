<?php

namespace Hooey\MortgageCalc\Api\Controllers;

use Flarum\Settings\SettingsRepositoryInterface;
use Laminas\Diactoros\Response\JsonResponse;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use Psr\Http\Server\RequestHandlerInterface;

/** Admin settings for the mortgage calculator (provident cap). */
class MortgageSettingsController implements RequestHandlerInterface
{
    use MortgageApiHelper;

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
        return new JsonResponse(['data' => [
            'provident_cap' => $this->providentCap($this->settings),
        ]]);
    }
}

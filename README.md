# 房贷计算器（leungking/mortgage-calc）

Flarum 2.1 / PHP ^8.3 扩展：`/mortgage` 独立计算器页、个人贷款方案
（绑定已认证房屋，依赖 `leungking/residences` ^1.1）、提前还款/商转公/
利率变更试算、参考利率 feed。

## 计算器页（1.2.0）

`/mortgage`：纯公积金 / 纯商业贷款 / 组合贷三选一；房屋总价（元/万元
切换）→首付比例/首付金额→贷款总额联动（改贷款额反推首付）；结果显示
总价、首付、贷款、月供、总利息、贷款本息与购房总支出，组合贷分列两笔
并自动配平商贷额。公积金利率按首套/二套与期限预填：首套 2.1%/2.6%，二套 2.525%/3.075%
（5年及以下/5年以上，深圳市住房公积金管理中心现行值，后台参考利率可维护，可改）。
另有深圳规则公积金贷款额度试算（余额倍数、最高额度上浮、还款能力三者取最小，
参数后台可维护），借鉴深圳公积金官方贷款计算器，测算仅供参考，商贷预填 3.05%。期限 5/10/15/20/25/30 年
或自定义月数；提前还款试算（减少月供/缩短期限，组合贷先还高利率部分，
提前还款本金计入总支出并显示省利息）；逐月还款计划表可展开分页查看。
登录且已认证住户可一键带入自己房屋总价（`sale_total_price`），游客与
未认证用户只用手动输入。

## 功能与接口

- 方案：`GET/POST /api/hooey/mortgages`、`GET/PATCH/DELETE /api/hooey/mortgages/{id}`
  （仅本人方案；创建/保存须绑定自己已认证的房屋）。
  列表分页：`limit`（默认 50，上限 50）、`offset` 或 `page`（1 起），
  非法参数返回 422；响应含 `meta{total,limit,offset,has_more,provident_cap}`。
- 子记录：提前还款/商转公/利率变更各方案上限 100 条，超限 422
  （利率变更同日同部分为替换，不计新增）。
- 参考利率：`GET /api/hooey/mortgage-rates`（登录用户）只返回已生效
  （`effective_date <= 今天`）的最新值，含来源与 `provident_cap`；
  未来日期的利率到期前不影响计算。缺失的默认利率在首次读取时以
  `insertOrIgnore` + 唯一键 `unique(rate_key, effective_date)` 幂等播种，
  默认齐全时 GET 不写库。
- 管理员录入利率：`POST /api/hooey/admin/mortgage-rates`
  （仅管理员），参数 `rate_key`（`lpr_5y`/`sz_commercial`/`gjj_first_5y`/
  `gjj_first_over5y`/`gjj_second_5y`/`gjj_second_over5y`，旧键 `gjj_5y`/`gjj_over5y` 保留）、`rate_value`、`effective_date`、`source`（来源说明必填）。
  同类型同日期重复提交为修正该条。
- 后台页：扩展设置页可改组合贷公积金上限、额度试算参数（余额倍数、单独/共同最高额度、各上浮比例、还款能力比例）、录入参考利率。

## 还款提醒（1.4.0）

已保存方案的下次还款日前，默认提前 7 天、1 天各发一次站内通知
（不发邮件），每天 09:00（Asia/Shanghai）由 Flarum schedule 触发
（宿主 cron 每分钟跑 `flarum schedule:run`）。同一期同一档只发一次
（去重表 `hooey_mortgage_reminder_logs` 唯一键）；中途启用/漏跑时
只补发一条最紧急档，不轰炸。用户开关在 `/mortgage` 页（与通知设置
里同一偏好 `notify_mortgageRepaymentDue_alert`，默认开）；后台可改
启用状态与提前天数（`reminder_enabled` / `reminder_days`，如 `7,1`）。
手动：`php flarum mortgage:remind --dry-run`。

## 设置

- `hooey-mortgage-calc.provident_cap`（默认 `700000`）：组合贷保存时
  公积金金额留空，按此上限默认分配、其余为商贷；明确填写的公积金
  金额不截断（家庭可能获批更高额度）。该值通过 API 与前台提示明示，
  不再静默硬编码。管理员接口：`GET/PATCH /api/hooey/admin/mortgage-settings`。

## 计算口径

等额本息/等额本金、组合贷、提前还款（减少月供/缩短年限）、商转公、
利率变更。汇总的累计本金/总本金/还款总额包含提前还款本金
（`total_extra` 单独列出）。

## 开发

```bash
php tests/run.php          # 纯 PHP 计算/利率生效日测试，无需数据库
cd js && npm install && npm run build   # 构建 dist，构建后删除 node_modules
```

MIT License。

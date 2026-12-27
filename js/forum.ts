import app from 'flarum/forum/app';
import Component from 'flarum/common/Component';
import { extend } from 'flarum/common/extend';
import Notification from 'flarum/forum/components/Notification';
import NotificationGrid from 'flarum/forum/components/NotificationGrid';
import m from 'mithril';

// 房贷计算器 (1.2.0): 纯公积金 / 纯商业贷款 / 组合贷，房屋总价→首付→
// 贷款总额联动，提前还款试算，逐月还款计划表。纯前端计算；登录且已
// 认证的住户可一键带入自己房屋的总价（接口只返回本人房屋）。

function num(v: any): number {
  const n = parseFloat(v);
  return isNaN(n) ? 0 : n;
}
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function fmt(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function wan(n: number): string {
  return '约 ' + (n / 10000).toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + ' 万元';
}

// 公积金利率预填：优先后台参考利率（管理员维护），无则用深圳公积金
// 中心现行值：首套 2.1/2.6，二套 2.525/3.075（5年及以下/5年以上）。
const GJJ_FALLBACK: Record<string, number> = {
  gjj_first_5y: 2.1, gjj_first_over5y: 2.6, gjj_second_5y: 2.525, gjj_second_over5y: 3.075,
};
function gjjRateValue(houseType: string, months: number): number {
  const key = 'gjj_' + houseType + (months <= 60 ? '_5y' : '_over5y');
  const feed = (app as any).forum?.attribute?.('hooeyMortgageRates');
  const v = feed && feed[key] ? Number(feed[key].rate) : NaN;
  return v > 0 ? v : GJJ_FALLBACK[key];
}
function defaultGjjRate(months: number, houseType: string = 'first'): string {
  return String(gjjRateValue(houseType, months));
}
function quotaParam(key: string, fallback: number): number {
  const v = Number((app as any).forum?.attribute?.('hooeyMortgageQuota_' + key));
  return isNaN(v) ? fallback : v;
}

function monthlyPayment(principal: number, annualRate: number, method: string, n: number): number {
  if (n <= 0 || principal <= 0) return 0;
  const r = annualRate / 100 / 12;
  if (method === 'principal') return round2(principal / n + principal * r);
  if (r <= 0) return round2(principal / n);
  const pow = Math.pow(1 + r, n);
  return round2((principal * r * pow) / (pow - 1));
}

function periodsFor(principal: number, annualRate: number, payment: number): number {
  if (principal <= 0.005) return 0;
  const r = annualRate / 100 / 12;
  if (r <= 0) return Math.ceil(principal / Math.max(0.01, payment));
  if (payment <= principal * r) return 1200;
  return Math.ceil(-Math.log(1 - (r * principal) / payment) / Math.log(1 + r) - 1e-9);
}

interface PartInput {
  key: string;
  label: string;
  principal: number;
  rate: number;
}

// Schedule engine mirroring the server MortgageSchedule: per-period
// rounding to cents, early repayment hits the higher-rate part first and
// its principal counts into total principal / total payment.
function buildSchedule(partsIn: PartInput[], method: string, months: number, early: any) {
  const parts = partsIn
    .filter((p) => p.principal > 0)
    .sort((a, b) => b.rate - a.rate)
    .map((p) => ({
      ...p,
      remaining: round2(p.principal),
      periodsLeft: months,
      payment: monthlyPayment(p.principal, p.rate, method, months),
      base: p.principal / months,
      interestTotal: 0,
      principalTotal: 0,
      firstPayment: 0,
      decline: 0,
    }));
  const periods: any[] = [];
  let cumP = 0;
  let cumI = 0;
  let totalExtra = 0;
  let k = 0;
  while (k < months + 1200 && parts.some((s) => s.remaining > 0.005 && s.periodsLeft > 0)) {
    k++;
    const row: any = { n: k, principal: 0, interest: 0, payment: 0, extra: 0, byPart: {} };
    for (const s of parts) {
      if (s.remaining <= 0.005 || s.periodsLeft <= 0) continue;
      const r = s.rate / 100 / 12;
      const interest = round2(s.remaining * r);
      let princ =
        s.periodsLeft <= 1
          ? s.remaining
          : method === 'equal'
            ? Math.min(round2(s.payment - interest), s.remaining)
            : Math.min(round2(s.base), s.remaining);
      princ = round2(Math.max(0, princ));
      row.principal += princ;
      row.interest += interest;
      row.payment += princ + interest;
      row.byPart[s.key] = round2(princ + interest);
      if (!s.firstPayment) s.firstPayment = round2(princ + interest);
      if (method === 'principal') s.decline = round2(s.base * r);
      s.interestTotal = round2(s.interestTotal + interest);
      s.principalTotal = round2(s.principalTotal + princ);
      s.remaining = round2(s.remaining - princ);
      s.periodsLeft--;
    }
    if (early && early.amount > 0 && k === early.afterPeriod) {
      let extra = round2(early.amount);
      for (const s of parts) {
        if (extra <= 0) break;
        if (s.remaining <= 0.005) continue;
        const take = round2(Math.min(extra, s.remaining));
        s.remaining = round2(s.remaining - take);
        s.principalTotal = round2(s.principalTotal + take);
        extra = round2(extra - take);
        row.extra = round2(row.extra + take);
        if (early.mode === 'reduce_payment') {
          if (method === 'equal') s.payment = monthlyPayment(s.remaining, s.rate, method, s.periodsLeft);
          else s.base = s.periodsLeft > 0 ? s.remaining / s.periodsLeft : 0;
        } else if (method === 'equal') {
          s.periodsLeft = periodsFor(s.remaining, s.rate, s.payment);
        } else {
          s.periodsLeft = s.base > 0 ? Math.ceil(s.remaining / s.base - 1e-9) : 0;
        }
      }
      totalExtra = row.extra;
    }
    row.principal = round2(row.principal);
    row.interest = round2(row.interest);
    row.payment = round2(row.payment);
    cumP = round2(cumP + row.principal + row.extra);
    cumI = round2(cumI + row.interest);
    row.remaining = round2(Math.max(0, parts.reduce((a, s) => a + s.remaining, 0)));
    periods.push(row);
  }
  return {
    periods,
    parts,
    count: periods.length,
    totalPrincipal: cumP,
    totalInterest: cumI,
    totalPayment: round2(cumP + cumI),
    totalExtra,
    firstPayment: periods.length ? periods[0].payment : 0,
    decline: periods.length > 1 ? round2(periods[0].payment - periods[1].payment) : 0,
  };
}

const INPUT_STYLE: any = {
  width: '100%',
  boxSizing: 'border-box',
  fontSize: '16px',
  color: 'var(--text-color)',
  backgroundColor: 'var(--body-bg)',
  border: '1px solid color-mix(in srgb, var(--muted-color) 35%, transparent)',
  borderRadius: '6px',
  padding: '10px 12px',
};
const SELECT_STYLE: any = {
  ...INPUT_STYLE,
  height: '48px',
  padding: '0 36px 0 12px',
  appearance: 'none',
  WebkitAppearance: 'none',
  backgroundImage:
    "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'><path d='M1 1l5 5 5-5' fill='none' stroke='%23111827' stroke-width='2'/></svg>\")",
  backgroundRepeat: 'no-repeat',
  backgroundPosition: 'right 12px center',
  backgroundSize: '12px 8px',
};
const HINT_STYLE: any = { fontSize: '14px', color: 'var(--muted-color)', margin: '4px 0 0' };

// NOTE: Flarum 2.x DefaultResolver only accepts Component subclasses as
// route components; a plain object component silently redirects home.
class MortgagePage extends Component {
  loanType: string = 'combined'; // gjj | commercial | combined
  method: string = 'equal'; // equal 等额本息 | principal 等额本金
  totalPrice: string = '2000000';
  priceUnit: string = 'yuan'; // yuan | wan (display only)
  downRatio: string = '20';
  downAmount: string = '400000';
  loanTotal: string = '1600000';
  gjjAmount: string = '700000';
  houseType: string = 'first'; // first 首套 | second 二套
  gjjRate: string = '2.6';
  gjjRateTouched: boolean = false;
  comRate: string = '3.05';
  termYears: string = '30';
  customMonths: string = '';
  earlyEnabled: boolean = false;
  earlyAfter: string = '12';
  earlyAmount: string = '100000';
  earlyMode: string = 'reduce_payment';
  showSchedule: boolean = false;
  scheduleShown: number = 12;
  myHouses: any[] = [];
  sourceHouse: string = '';
  quotaBalance: string = '';
  quotaBase: string = '';
  quotaJoint: boolean = false;
  quotaNewFamily: boolean = false;
  quotaMultiChild: boolean = false;
  quotaAffordable: boolean = false;
  quotaNoWithdraw: boolean = false;
  reminderBusy: boolean = false;
  reminderError: string = '';

  oninit(vnode: any) {
    super.oninit(vnode);
    // Only logged-in users: the API returns the actor's own certified
    // houses; guests never trigger the request.
    if ((app as any).session.user) {
      (app as any)
        .request({ method: 'GET', url: '/api/hooey/my-residences' })
        .then(
          (res: any) => {
            this.myHouses = (res.data || []).filter(
              (h: any) => (!h.status || h.status === 'active') && Number(h.sale_total_price) > 0
            );
            m.redraw();
          },
          () => {}
        );
    }
  }

  reminderDaysLabel(): string {
    const raw = String((app as any).forum?.attribute?.('hooeyMortgageReminderDays') || '7,1');
    const days = raw.split(',').map((x) => parseInt(x.trim(), 10)).filter((x) => !isNaN(x) && x >= 0 && x <= 30);
    const list = days.length ? days : [7, 1];
    return list.map((d) => (d === 0 ? '还款当天' : `提前 ${d} 天`)).join('、');
  }

  reminderEnabledForMe(): boolean {
    const user = (app as any).session.user;
    if (!user) return false;
    try {
      const prefs = user.preferences() || {};
      return prefs['notify_mortgageRepaymentDue_alert'] !== false;
    } catch (e) {
      return true;
    }
  }

  toggleReminder() {
    const user = (app as any).session.user;
    if (!user || this.reminderBusy) return;
    const next = !this.reminderEnabledForMe();
    this.reminderBusy = true;
    this.reminderError = '';
    const done = () => { this.reminderBusy = false; m.redraw(); };
    const fail = () => { this.reminderBusy = false; this.reminderError = '保存失败，请重试。'; m.redraw(); };
    try {
      if (typeof user.savePreferences === 'function') {
        user.savePreferences({ notify_mortgageRepaymentDue_alert: next }).then(done, fail);
      } else {
        const prefs = { ...(user.preferences() || {}), notify_mortgageRepaymentDue_alert: next };
        user.save({ preferences: prefs }).then(done, fail);
      }
    } catch (e) {
      fail();
    }
  }

  reminderRow() {
    const user = (app as any).session.user;
    if (!user) return null;
    const globallyOn = (app as any).forum?.attribute?.('hooeyMortgageReminderEnabled') !== false;
    if (!globallyOn) {
      return m('p', { style: HINT_STYLE }, '还款提醒：管理员已关闭。');
    }
    return m('div', { style: 'margin:12px 0; display:flex; align-items:center; gap:8px; flex-wrap:wrap;' }, [
      m('label', { style: 'display:flex; align-items:center; gap:6px; font-size:16px; cursor:pointer;' }, [
        m('input', {
          type: 'checkbox',
          checked: this.reminderEnabledForMe(),
          disabled: this.reminderBusy,
          onchange: () => this.toggleReminder(),
        }),
        `还款站内提醒（${this.reminderDaysLabel()}各一次）`,
      ]),
      this.reminderError ? m('span', { style: 'color:#dc2626; font-size:14px;' }, this.reminderError) : null,
    ]);
  }

  months(): number {
    const custom = Math.floor(num(this.customMonths));
    if (custom > 0) return Math.min(684, custom);
    return Math.min(684, Math.max(1, Math.floor(num(this.termYears)) * 12));
  }

  providentCap(): number {
    const v = Number((app as any).forum?.attribute?.('hooeyMortgageProvidentCap'));
    return v > 0 ? v : 700000;
  }

  // ---- total price / down payment / loan linkage ----
  setTotalPrice(v: number) {
    this.totalPrice = String(round2(Math.max(0, v)));
    this.applyDownRatio();
  }
  applyDownRatio() {
    const total = num(this.totalPrice);
    const ratio = Math.min(100, Math.max(0, num(this.downRatio)));
    this.downAmount = String(round2((total * ratio) / 100));
    this.loanTotal = String(round2(total - num(this.downAmount)));
    this.clampGjj();
  }
  setDownAmount(v: number) {
    const total = num(this.totalPrice);
    this.downAmount = String(round2(Math.max(0, v)));
    this.loanTotal = String(round2(total - num(this.downAmount)));
    this.downRatio = total > 0 ? String(round2((num(this.downAmount) / total) * 100)) : '0';
    this.clampGjj();
  }
  setLoanTotal(v: number) {
    const total = num(this.totalPrice);
    this.loanTotal = String(round2(Math.max(0, v)));
    this.downAmount = String(round2(total - num(this.loanTotal)));
    this.downRatio = total > 0 ? String(round2((num(this.downAmount) / total) * 100)) : '0';
    this.clampGjj();
  }
  clampGjj() {
    if (num(this.gjjAmount) > num(this.loanTotal)) this.gjjAmount = this.loanTotal;
  }
  setTerm(years: string, custom: string) {
    this.termYears = years;
    this.customMonths = custom;
    if (!this.gjjRateTouched) this.gjjRate = defaultGjjRate(this.months(), this.houseType);
  }

  parts(): PartInput[] {
    const loan = num(this.loanTotal);
    if (this.loanType === 'gjj')
      return [{ key: 'gjj', label: '公积金贷款', principal: loan, rate: num(this.gjjRate) }];
    if (this.loanType === 'commercial')
      return [{ key: 'commercial', label: '商业贷款', principal: loan, rate: num(this.comRate) }];
    const gjj = Math.min(Math.max(0, num(this.gjjAmount)), loan);
    return [
      { key: 'gjj', label: '公积金贷款', principal: gjj, rate: num(this.gjjRate) },
      { key: 'commercial', label: '商业贷款', principal: round2(loan - gjj), rate: num(this.comRate) },
    ];
  }

  quota() {
    const balance = num(this.quotaBalance);
    const base = num(this.quotaBase);
    const byBalance0 = balance * quotaParam('balance_multiple', 16);
    const byBalance = this.quotaNoWithdraw ? byBalance0 * (1 + quotaParam('no_withdraw_uplift', 10) / 100) : byBalance0;
    let uplift = this.houseType === 'first' ? quotaParam('uplift_first', 60) : 0;
    let family = 0;
    if (this.quotaNewFamily) family = Math.max(family, quotaParam('uplift_new_family', 50));
    if (this.quotaMultiChild) family = Math.max(family, quotaParam('uplift_multi_child', 70));
    uplift += family;
    if (this.quotaAffordable) uplift += quotaParam('uplift_affordable', 40);
    const capBase = this.quotaJoint ? quotaParam('cap_joint', 1300000) : quotaParam('cap_single', 700000);
    const byCap = capBase * (1 + uplift / 100);
    let byRepay: number | null = null;
    if (base > 0) {
      const monthlyCap = (base * quotaParam('repayment_ratio', 50)) / 100;
      const r = num(this.gjjRate) / 100 / 12;
      const n = this.months();
      byRepay = r > 0 ? (monthlyCap * (1 - Math.pow(1 + r, -n))) / r : monthlyCap * n;
    }
    let q = Math.min(byBalance, byCap);
    if (byRepay !== null) q = Math.min(q, byRepay);
    return { quota: round2(Math.max(0, q)), byBalance: round2(byBalance), byCap: round2(byCap), byRepay: byRepay === null ? null : round2(byRepay), uplift };
  }

  errors(): string[] {
    const e: string[] = [];
    const total = num(this.totalPrice);
    const down = num(this.downAmount);
    const loan = num(this.loanTotal);
    if (total <= 0) e.push('请填写房屋总价。');
    if (down < 0) e.push('首付不能为负数（贷款总额已超过房屋总价）。');
    if (total > 0 && down >= total) e.push('首付须小于房屋总价。');
    if (loan <= 0) e.push('贷款总额须大于 0。');
    if (this.loanType === 'combined' && (num(this.gjjAmount) <= 0 || num(this.gjjAmount) >= loan))
      e.push('组合贷的公积金金额须大于 0 且小于贷款总额，商贷金额自动配平。');
    if (num(this.gjjRate) < 0 || num(this.gjjRate) > 20 || num(this.comRate) < 0 || num(this.comRate) > 20)
      e.push('年利率须在 0–20% 之间。');
    if (this.months() < 1 || this.months() > 684) e.push('期限须在 1–684 个月之间。');
    if (this.earlyEnabled) {
      const after = Math.floor(num(this.earlyAfter));
      if (after < 1 || after >= this.months()) e.push('提前还款期数须在第 1 期之后、最后一期之前。');
      if (num(this.earlyAmount) <= 0) e.push('提前还款金额须大于 0。');
    }
    return e;
  }

  field(label: string, input: any, hint?: string) {
    return m('div', { style: 'margin-bottom:12px;' }, [
      m('label', { style: 'display:block; font-size:16px; margin-bottom:4px;' }, label),
      input,
      hint ? m('p', { style: HINT_STYLE }, hint) : null,
    ]);
  }

  moneyInput(value: string, oninput: (v: string) => void, attrs: any = {}) {
    return m('input', {
      style: INPUT_STYLE,
      type: 'number',
      min: '0',
      step: attrs.step || '1000',
      value,
      oninput: (e: any) => oninput(e.target.value),
    });
  }

  choiceRow(label: string, options: [string, string][], current: string, pick: (v: string) => void) {
    return m('div', { style: 'margin-bottom:12px;' }, [
      m('label', { style: 'display:block; font-size:16px; margin-bottom:4px;' }, label),
      m(
        'div',
        { style: 'display:flex; flex-wrap:wrap; gap:8px;' },
        options.map(([v, l]) =>
          m(
            'button.Button',
            {
              type: 'button',
              className: current === v ? 'Button--primary' : '',
              onclick: () => pick(v),
            },
            l
          )
        )
      ),
    ]);
  }

  view() {
    const months = this.months();
    const errors = this.errors();
    const early = this.earlyEnabled
      ? { afterPeriod: Math.floor(num(this.earlyAfter)), amount: num(this.earlyAmount), mode: this.earlyMode }
      : null;
    const sched = errors.length ? null : buildSchedule(this.parts(), this.method, months, early);
    const base = sched && early ? buildSchedule(this.parts(), this.method, months, null) : null;
    const total = num(this.totalPrice);
    const down = num(this.downAmount);
    const loan = num(this.loanTotal);
    const priceScale = this.priceUnit === 'wan' ? 10000 : 1;

    return m('div.container', [
      m(
        'div.HooeyMortgage',
        {
          style:
            'border:1px solid color-mix(in srgb, var(--muted-color) 35%, transparent); border-radius:8px; padding:16px; margin-bottom:12px; max-width:720px; background:var(--body-bg);',
        },
        [
          m('h2', '房贷计算器'),
          m('p', { style: HINT_STYLE }, [
            '结果仅供参考，以银行/公积金中心审批为准。',
            m('a', { href: 'https://zjj.sz.gov.cn/ztfw/zfgjj/dkjsq/index.html', target: '_blank', rel: 'noopener' }, '深圳公积金官方计算器'),
          ]),

          this.reminderRow(),

          this.myHouses.length
            ? m('div', { style: 'margin:12px 0;' }, [
                m('label', { style: 'display:block; font-size:16px; margin-bottom:4px;' }, '我的房屋（一键带入总价）'),
                m(
                  'div',
                  { style: 'display:flex; flex-wrap:wrap; gap:8px;' },
                  this.myHouses.map((h: any) =>
                    m(
                      'button.Button',
                      {
                        type: 'button',
                        onclick: () => {
                          this.setTotalPrice(Number(h.sale_total_price));
                          this.sourceHouse = `${h.community}${h.building}${h.unit}${h.room_no}${h.layout_name ? ' · ' + h.layout_name : ''}`;
                        },
                      },
                      `${h.building}${h.unit}${h.room_no} · 总价 ¥${fmt(Number(h.sale_total_price))}` +
                        (h.forecast_area ? ` · ${h.forecast_area}㎡` : '')
                    )
                  )
                ),
              ])
            : null,

          this.choiceRow(
            '贷款类型',
            [
              ['gjj', '纯公积金'],
              ['commercial', '纯商业贷款'],
              ['combined', '组合贷'],
            ],
            this.loanType,
            (v) => {
              this.loanType = v;
              if (v === 'combined' && num(this.gjjAmount) <= 0)
                this.gjjAmount = String(Math.min(this.providentCap(), loan));
            }
          ),
          this.loanType !== 'commercial'
            ? this.choiceRow(
                '公积金套数',
                [
                  ['first', '首套房'],
                  ['second', '第二套房'],
                ],
                this.houseType,
                (v) => {
                  this.houseType = v;
                  if (!this.gjjRateTouched) this.gjjRate = defaultGjjRate(this.months(), v);
                }
              )
            : null,
          this.choiceRow(
            '还款方式',
            [
              ['equal', '等额本息'],
              ['principal', '等额本金'],
            ],
            this.method,
            (v) => {
              this.method = v;
            }
          ),

          m('div', { style: 'display:flex; flex-wrap:wrap; gap:12px;' }, [
            m('div', { style: 'flex:2 1 220px;' }, [
              this.field(
                `房屋总价（${this.priceUnit === 'wan' ? '万元' : '元'}）`,
                this.moneyInput(
                  String(round2(total / priceScale)),
                  (v) => {
                    this.setTotalPrice(num(v) * priceScale);
                    this.sourceHouse = '';
                  },
                  { step: this.priceUnit === 'wan' ? '1' : '10000' }
                ),
                `¥${fmt(total)}（${wan(total)}）` + (this.sourceHouse ? ` · 来源：我的房屋 ${this.sourceHouse}` : '')
              ),
            ]),
            m('div', { style: 'flex:1 1 120px;' }, [
              this.field(
                '总价单位',
                m(
                  'select',
                  {
                    style: SELECT_STYLE,
                    value: this.priceUnit,
                    onchange: (e: any) => {
                      this.priceUnit = e.target.value;
                    },
                  },
                  [m('option', { value: 'yuan' }, '元'), m('option', { value: 'wan' }, '万元')]
                )
              ),
            ]),
          ]),

          m('div', { style: 'display:flex; flex-wrap:wrap; gap:12px;' }, [
            m('div', { style: 'flex:1 1 160px;' }, [
              this.field(
                '首付比例（%）',
                m('input', {
                  style: INPUT_STYLE,
                  type: 'number',
                  min: '0',
                  max: '100',
                  step: '1',
                  value: this.downRatio,
                  oninput: (e: any) => {
                    this.downRatio = e.target.value;
                    this.applyDownRatio();
                  },
                })
              ),
            ]),
            m('div', { style: 'flex:1 1 200px;' }, [
              this.field(
                '首付金额（元）',
                this.moneyInput(this.downAmount, (v) => this.setDownAmount(num(v))),
                wan(down)
              ),
            ]),
            m('div', { style: 'flex:1 1 200px;' }, [
              this.field(
                '贷款总额（元）',
                this.moneyInput(this.loanTotal, (v) => this.setLoanTotal(num(v))),
                `${wan(loan)}；改贷款额会自动反推首付`
              ),
            ]),
          ]),

          this.loanType !== 'commercial'
            ? m('div', { style: 'display:flex; flex-wrap:wrap; gap:12px;' }, [
                this.loanType === 'combined'
                  ? m('div', { style: 'flex:1 1 200px;' }, [
                      this.field(
                        '公积金贷款额（元）',
                        this.moneyInput(this.gjjAmount, (v) => {
                          this.gjjAmount = v;
                        }),
                        `商贷自动配平：¥${fmt(round2(loan - Math.min(num(this.gjjAmount), loan)))}（${wan(round2(loan - Math.min(num(this.gjjAmount), loan)))}）；公积金默认上限 ¥${fmt(this.providentCap())}`
                      ),
                    ])
                  : null,
                m('div', { style: 'flex:1 1 160px;' }, [
                  this.field(
                    '公积金年利率（%）',
                    m('input', {
                      style: INPUT_STYLE,
                      type: 'number',
                      min: '0',
                      max: '20',
                      step: '0.01',
                      value: this.gjjRate,
                      oninput: (e: any) => {
                        this.gjjRate = e.target.value;
                        this.gjjRateTouched = true;
                      },
                    }),
                    (this.houseType === 'first' ? '首套' : '二套') + '预填，可改'
                  ),
                ]),
              ])
            : null,

          this.loanType !== 'gjj'
            ? this.field(
                '商贷年利率（%）',
                m('input', {
                  style: INPUT_STYLE,
                  type: 'number',
                  min: '0',
                  max: '20',
                  step: '0.01',
                  value: this.comRate,
                  oninput: (e: any) => {
                    this.comRate = e.target.value;
                  },
                }),
                '预填 3.05%，请按贷款合同修改'
              )
            : null,

          m('div', { style: 'display:flex; flex-wrap:wrap; gap:12px;' }, [
            m('div', { style: 'flex:1 1 180px;' }, [
              this.field(
                '贷款期限',
                m(
                  'select',
                  {
                    style: SELECT_STYLE,
                    value: this.customMonths ? 'custom' : this.termYears,
                    onchange: (e: any) => {
                      if (e.target.value === 'custom') this.setTerm(this.termYears, String(months));
                      else this.setTerm(e.target.value, '');
                    },
                  },
                  [
                    ...[5, 10, 15, 20, 25, 30].map((y) => m('option', { value: String(y) }, `${y} 年（${y * 12} 期）`)),
                    m('option', { value: 'custom' }, '自定义月数'),
                  ]
                )
              ),
            ]),
            this.customMonths
              ? m('div', { style: 'flex:1 1 160px;' }, [
                  this.field(
                    '自定义期限（月）',
                    m('input', {
                      style: INPUT_STYLE,
                      type: 'number',
                      min: '1',
                      max: '684',
                      value: this.customMonths,
                      oninput: (e: any) => this.setTerm(this.termYears, e.target.value),
                    })
                  ),
                ])
              : null,
          ]),

          m('div', { style: 'margin-bottom:12px;' }, [
            m('label', { style: 'font-size:16px; display:flex; gap:8px; align-items:center;' }, [
              m('input', {
                type: 'checkbox',
                checked: this.earlyEnabled,
                onchange: (e: any) => {
                  this.earlyEnabled = e.target.checked;
                },
              }),
              '试算提前还款',
            ]),
            this.earlyEnabled
              ? m('div', { style: 'display:flex; flex-wrap:wrap; gap:12px; margin-top:8px;' }, [
                  m('div', { style: 'flex:1 1 140px;' }, [
                    this.field(
                      '在第几期还款后',
                      m('input', {
                        style: INPUT_STYLE,
                        type: 'number',
                        min: '1',
                        value: this.earlyAfter,
                        oninput: (e: any) => {
                          this.earlyAfter = e.target.value;
                        },
                      })
                    ),
                  ]),
                  m('div', { style: 'flex:1 1 180px;' }, [
                    this.field(
                      '提前还款金额（元）',
                      this.moneyInput(this.earlyAmount, (v) => {
                        this.earlyAmount = v;
                      }),
                      '组合贷先还利率较高的商贷部分'
                    ),
                  ]),
                  m('div', { style: 'flex:1 1 160px;' }, [
                    this.field(
                      '提前还款方式',
                      m(
                        'select',
                        {
                          style: SELECT_STYLE,
                          value: this.earlyMode,
                          onchange: (e: any) => {
                            this.earlyMode = e.target.value;
                          },
                        },
                        [
                          m('option', { value: 'reduce_payment' }, '减少月供（期限不变）'),
                          m('option', { value: 'shorten_term' }, '缩短期限（月供不变）'),
                        ]
                      )
                    ),
                  ]),
                ])
              : null,
          ]),

          this.loanType !== 'commercial'
            ? m('div', { style: 'border:1px dashed color-mix(in srgb, var(--muted-color) 45%, transparent); border-radius:8px; padding:12px; margin-bottom:12px;' }, [
                m('h3', { style: 'margin-top:0;' }, '公积金贷款额度试算（深圳规则）'),
                m('p', { style: HINT_STYLE }, '可贷额度取三者最小值。测算仅供参考。'),
                m('div', { style: 'display:flex; flex-wrap:wrap; gap:12px; margin-top:8px;' }, [
                  m('div', { style: 'flex:1 1 200px;' }, [this.field('公积金账户余额（元）', this.moneyInput(this.quotaBalance, (v) => { this.quotaBalance = v; }, { step: '1000' }))]),
                  m('div', { style: 'flex:1 1 200px;' }, [this.field('缴存基数合计（元/月，可空）', this.moneyInput(this.quotaBase, (v) => { this.quotaBase = v; }, { step: '100' }))]),
                ]),
                m('div', { style: 'display:flex; flex-wrap:wrap; gap:16px; font-size:16px;' },
                  ([
                    ['quotaJoint', '共同申请（两人及以上）'],
                    ['quotaNewFamily', '初婚初育家庭'],
                    ['quotaMultiChild', '两个及以上子女家庭'],
                    ['quotaAffordable', '购买保障性住房'],
                    ['quotaNoWithdraw', '连续三年以上未提取'],
                  ] as [string, string][]).map(([k, label]) =>
                    m('label', { style: 'display:flex; gap:6px; align-items:center;' }, [
                      m('input', { type: 'checkbox', checked: (this as any)[k], onchange: (e: any) => { (this as any)[k] = e.target.checked; } }),
                      label,
                    ])
                  )
                ),
                num(this.quotaBalance) > 0
                  ? m('div', { style: 'font-size:16px; line-height:1.8; margin-top:8px;' }, [
                      m('div', `按余额：¥${fmt(this.quota().byBalance)}；按最高额度（上浮 ${this.quota().uplift}%）：¥${fmt(this.quota().byCap)}` + (this.quota().byRepay !== null ? `；按还款能力：¥${fmt(this.quota().byRepay as number)}` : '')),
                      m('div', [m('strong', `试算可贷额度：¥${fmt(this.quota().quota)}（${wan(this.quota().quota)}）`)]),
                      m('button.Button', {
                        type: 'button',
                        style: 'margin-top:8px;',
                        onclick: () => {
                          const q = Math.min(this.quota().quota, num(this.loanTotal));
                          if (this.loanType === 'combined') this.gjjAmount = String(round2(q));
                          else this.setLoanTotal(q);
                        },
                      }, '带入公积金贷款额'),
                    ])
                  : m('p', { style: HINT_STYLE }, '填账户余额后显示试算额度。'),
              ])
            : null,
          m('hr'),
          m('h3', '计算结果'),
          errors.length
            ? m(
                'ul',
                { style: 'color:color-mix(in srgb, #dc2626 60%, var(--text-color)); font-size:16px;' },
                errors.map((e) => m('li', e))
              )
            : sched
              ? m('div', { style: 'font-size:16px; line-height:1.8;' }, [
                  m('div', `房屋总价：¥${fmt(total)}（${wan(total)}）`),
                  m('div', `首付：¥${fmt(down)}（${wan(down)}，占 ${total > 0 ? round2((down / total) * 100) : 0}%）`),
                  m('div', `贷款总额：¥${fmt(loan)}（${wan(loan)}）`),
                  sched.parts.map((p: any) =>
                    m(
                      'div',
                      { style: 'margin-left:16px; color:var(--text-color);' },
                      `${p.label}：¥${fmt(p.principal)} · 年利率 ${p.rate}% · ` +
                        (this.method === 'equal'
                          ? `月供 ¥${fmt(p.firstPayment)}`
                          : `首月 ¥${fmt(p.firstPayment)}，每月递减 ¥${fmt(p.decline)}`) +
                        ` · 总利息 ¥${fmt(p.interestTotal)}`
                    )
                  ),
                  this.method === 'equal'
                    ? m('div', [m('strong', `每月月供：¥${fmt(sched.firstPayment)}`)])
                    : m('div', [
                        m('strong', `首月月供：¥${fmt(sched.firstPayment)}`),
                        `，每月递减 ¥${fmt(sched.decline)}`,
                      ]),
                  m('div', `贷款总利息：¥${fmt(sched.totalInterest)}（${wan(sched.totalInterest)}）`),
                  m('div', `贷款还款总额（本息）：¥${fmt(sched.totalPayment)}`),
                  m('div', [
                    m('strong', `购房总支出（首付+贷款本息）：¥${fmt(round2(down + sched.totalPayment))}`),
                    `（${wan(round2(down + sched.totalPayment))}）`,
                  ]),
                  m('div', `还款期数：${sched.count} 期`),
                  base
                    ? m('div', { style: 'color:color-mix(in srgb, #15803d 60%, var(--text-color));' }, [
                        `提前还款 ¥${fmt(sched.totalExtra)} 后：省利息 ¥${fmt(round2(base.totalInterest - sched.totalInterest))}` +
                          (this.earlyMode === 'shorten_term'
                            ? `，期数 ${base.count} → ${sched.count} 期`
                            : `，提前还款后月供见计划表第 ${Math.floor(num(this.earlyAfter)) + 1} 期`),
                      ])
                    : null,
                  m(
                    'button.Button',
                    {
                      type: 'button',
                      style: 'margin-top:12px;',
                      onclick: () => {
                        this.showSchedule = !this.showSchedule;
                        this.scheduleShown = 12;
                      },
                    },
                    this.showSchedule ? `收起还款计划表（共 ${sched.count} 期）` : `展开还款计划表（共 ${sched.count} 期）`
                  ),
                  this.showSchedule
                    ? m('div', [
                        m('div', { style: 'overflow-x:auto; margin-top:8px;' }, [
                          m('table', { style: 'border-collapse:collapse; font-size:14px; white-space:nowrap;' }, [
                            m(
                              'thead',
                              m(
                                'tr',
                                [
                                  '期数',
                                  '本金',
                                  '利息',
                                  ...(this.loanType === 'combined' ? ['公积金月供', '商贷月供'] : []),
                                  '月供',
                                  '提前还款',
                                  '剩余本金',
                                ].map((h) =>
                                  m('th', { style: 'border:1px solid color-mix(in srgb, var(--muted-color) 35%, transparent); padding:6px 8px; text-align:left;' }, h)
                                )
                              )
                            ),
                            m(
                              'tbody',
                              sched.periods.slice(0, this.scheduleShown).map((p: any) =>
                                m('tr', [
                                  m('td', { style: 'border:1px solid color-mix(in srgb, var(--muted-color) 35%, transparent); padding:6px 8px;' }, p.n),
                                  m('td', { style: 'border:1px solid color-mix(in srgb, var(--muted-color) 35%, transparent); padding:6px 8px;' }, fmt(p.principal)),
                                  m('td', { style: 'border:1px solid color-mix(in srgb, var(--muted-color) 35%, transparent); padding:6px 8px;' }, fmt(p.interest)),
                                  ...(this.loanType === 'combined'
                                    ? [
                                        m('td', { style: 'border:1px solid color-mix(in srgb, var(--muted-color) 35%, transparent); padding:6px 8px;' }, fmt(p.byPart.gjj || 0)),
                                        m('td', { style: 'border:1px solid color-mix(in srgb, var(--muted-color) 35%, transparent); padding:6px 8px;' }, fmt(p.byPart.commercial || 0)),
                                      ]
                                    : []),
                                  m('td', { style: 'border:1px solid color-mix(in srgb, var(--muted-color) 35%, transparent); padding:6px 8px;' }, fmt(p.payment)),
                                  m('td', { style: 'border:1px solid color-mix(in srgb, var(--muted-color) 35%, transparent); padding:6px 8px;' }, p.extra ? fmt(p.extra) : '—'),
                                  m('td', { style: 'border:1px solid color-mix(in srgb, var(--muted-color) 35%, transparent); padding:6px 8px;' }, fmt(p.remaining)),
                                ])
                              )
                            ),
                          ]),
                        ]),
                        this.scheduleShown < sched.count
                          ? m('div', { style: 'display:flex; gap:8px; margin-top:8px;' }, [
                              m(
                                'button.Button',
                                {
                                  type: 'button',
                                  onclick: () => {
                                    this.scheduleShown += 60;
                                  },
                                },
                                `再显示 60 期（已显示 ${Math.min(this.scheduleShown, sched.count)}/${sched.count}）`
                              ),
                              m(
                                'button.Button',
                                {
                                  type: 'button',
                                  onclick: () => {
                                    this.scheduleShown = sched.count;
                                  },
                                },
                                '显示全部'
                              ),
                            ])
                          : null,
                      ])
                    : null,
                ])
              : null,
        ]
      ),
    ]);
  }
}

class MortgageRepaymentDueNotification extends Notification {
  // System notification avatar: teal circle + white bell (no user avatar,
  // no blank circle — the blueprint has no fromUser).
  view(vnode: any) {
    const v: any = super.view(vnode);
    if (v && v.attrs) {
      v.attrs.avatar = m(
        'span.Avatar.SystemNotificationAvatar',
        {
          title: '系统通知',
          'aria-label': '系统通知',
          style: 'background:linear-gradient(135deg,#0e7c86,#0a5c66);color:#fff;',
        },
        m('i.fas.fa-bell', { 'aria-hidden': 'true' })
      );
    }
    return v;
  }
  icon() {
    return 'fas fa-calendar-check';
  }
  href() {
    return '/my-houses';
  }
  content() {
    const c = this.attrs.notification.content() || {};
    const when = c.days_until === 0 ? '今天到期' : c.days_until === 1 ? '明天到期' : `${c.days_until} 天内到期`;
    return `房贷还款提醒：第 ${c.period_n} 期 ${c.date} ${when}`;
  }
  excerpt() {
    const c = this.attrs.notification.content() || {};
    return c.payment ? `应还 ¥${fmt(Number(c.payment))}` : '';
  }
}

(app as any).initializers.add('leungking-mortgage-calc', () => {
  (app as any).routes['hooey.mortgage'] = {
    path: '/mortgage',
    component: MortgagePage,
  };
  try {
    (app as any).notificationComponents.mortgageRepaymentDue = MortgageRepaymentDueNotification;
    extend((NotificationGrid as any).prototype, 'notificationTypes', function (items: any) {
      items.add('mortgageRepaymentDue', {
        name: 'mortgageRepaymentDue',
        icon: 'fas fa-calendar-check',
        label: (app as any).translator.trans('hooey-mortgage-calc.forum.settings.notify_mortgage_due_label'),
      });
    });
  } catch (e) {
    // Notification rendering is best-effort; alerts still stored.
  }
});

import app from 'flarum/admin/app';
import ExtensionPage from 'flarum/admin/components/ExtensionPage';
import m from 'mithril';

const RATE_KEYS: Record<string, string> = {
  lpr_5y: 'LPR 5年期',
  sz_commercial: '深圳商贷',
  gjj_first_5y: '公积金首套5年及以下',
  gjj_first_over5y: '公积金首套5年以上',
  gjj_second_5y: '公积金二套5年及以下',
  gjj_second_over5y: '公积金二套5年以上',
};

const QUOTA_FIELDS: Record<string, string> = {
  balance_multiple: '账户余额倍数',
  cap_single: '单独申请最高额度（元）',
  cap_joint: '共同申请最高额度（元）',
  uplift_first: '首套上浮（%）',
  uplift_new_family: '初婚初育上浮（%）',
  uplift_multi_child: '多子女上浮（%）',
  uplift_affordable: '保障性住房上浮（%）',
  no_withdraw_uplift: '三年未提取提高（%）',
  repayment_ratio: '月供占缴存基数上限（%）',
};

function req(method: string, url: string, body?: any) {
  return (app as any).request({ method, url, body });
}

function errText(e: any): string {
  return e?.response?.errors?.[0]?.detail || e?.message || '请求失败，请重试。';
}

// Minimal admin page (same registerPage + content() pattern as the
// residences admin): provident cap setting + reference-rate feed entry.
class MortgageAdminPage extends ExtensionPage {
  cap: string = '';
  quota: any = {};
  quotaNotice: string = '';
  reminderEnabled: boolean = true;
  reminderDays: string = '7,1';
  reminderNotice: string = '';
  rates: any = null;
  notice: string = '';
  error: string = '';
  busy: boolean = false;
  form: any = { rate_key: 'lpr_5y', rate_value: '', effective_date: '', source: '' };

  oninit(vnode: any) {
    super.oninit(vnode);
    this.load();
  }

  load() {
    req('GET', '/api/hooey/admin/mortgage-settings').then(
      (res: any) => {
        this.cap = String(res.data?.provident_cap ?? '');
        this.quota = res.data || {};
        this.reminderEnabled = res.data?.reminder_enabled !== false;
        this.reminderDays = String(res.data?.reminder_days ?? '7,1');
        m.redraw();
      },
      (e: any) => {
        this.error = errText(e);
        m.redraw();
      }
    );
    req('GET', '/api/hooey/mortgage-rates').then(
      (res: any) => {
        this.rates = res.data || null;
        m.redraw();
      },
      () => {}
    );
  }

  saveCap() {
    this.busy = true;
    this.notice = '';
    this.error = '';
    req('PATCH', '/api/hooey/admin/mortgage-settings', { provident_cap: Number(this.cap) }).then(
      (res: any) => {
        this.cap = String(res.data?.provident_cap ?? this.cap);
        this.notice = '公积金上限已保存。';
        this.busy = false;
        m.redraw();
      },
      (e: any) => {
        this.error = errText(e);
        this.busy = false;
        m.redraw();
      }
    );
  }

  saveReminder() {
    this.busy = true;
    this.reminderNotice = '';
    this.error = '';
    req('PATCH', '/api/hooey/admin/mortgage-settings', {
      reminder_enabled: this.reminderEnabled,
      reminder_days: this.reminderDays,
    }).then(
      (res: any) => {
        this.reminderEnabled = res.data?.reminder_enabled !== false;
        this.reminderDays = String(res.data?.reminder_days ?? this.reminderDays);
        this.reminderNotice = '还款提醒设置已保存。';
        this.busy = false;
        m.redraw();
      },
      (e: any) => { this.error = errText(e); this.busy = false; m.redraw(); }
    );
  }

  saveQuota() {
    this.busy = true;
    this.quotaNotice = '';
    this.error = '';
    const body: any = {};
    Object.keys(QUOTA_FIELDS).forEach((k) => { body['quota_' + k] = Number(this.quota['quota_' + k]); });
    req('PATCH', '/api/hooey/admin/mortgage-settings', body).then(
      (res: any) => { this.quota = res.data || this.quota; this.quotaNotice = '额度试算参数已保存。'; this.busy = false; m.redraw(); },
      (e: any) => { this.error = errText(e); this.busy = false; m.redraw(); }
    );
  }

  submitRate() {
    this.busy = true;
    this.notice = '';
    this.error = '';
    req('POST', '/api/hooey/admin/mortgage-rates', {
      rate_key: this.form.rate_key,
      rate_value: Number(this.form.rate_value),
      effective_date: this.form.effective_date,
      source: this.form.source,
    }).then(
      (res: any) => {
        const d = res.data || {};
        this.notice = d.in_force
          ? `已保存：${d.label} ${d.rate}%（${d.effective_date} 起生效）。`
          : `已保存：${d.label} ${d.rate}% 将于 ${d.effective_date} 起生效，此前不影响计算。`;
        this.busy = false;
        this.load();
        m.redraw();
      },
      (e: any) => {
        this.error = errText(e);
        this.busy = false;
        m.redraw();
      }
    );
  }

  content() {
    const field = (label: string, control: any) =>
      m('div.Form-group', [m('label', { style: { display: 'block', marginBottom: '4px' } }, label), control]);

    return m('div.container', [
      m('h2', '房贷计算器设置'),
      this.notice ? m('div.Alert.Alert--success', this.notice) : null,
      this.error ? m('div.Alert.Alert--error', this.error) : null,

      m('h3', '组合贷公积金上限'),
      m('p', '保存组合贷方案时公积金金额留空，将按此上限默认分配（其余为商贷）。明确填写的公积金金额不会被此上限截断。'),
      field(
        '公积金上限（元）',
        m('input.FormControl', {
          type: 'number',
          min: 1,
          value: this.cap,
          oninput: (e: any) => {
            this.cap = e.target.value;
          },
        })
      ),
      m('button.Button.Button--primary', { type: 'button', disabled: this.busy, onclick: () => this.saveCap() }, '保存上限'),

      m('h3', { style: { marginTop: '24px' } }, '还款提醒（站内通知）'),
      this.reminderNotice ? m('div.Alert.Alert--success', this.reminderNotice) : null,
      m('p', '每天 09:00 检查已保存的贷款方案，按下面天数各发一次站内通知（不发邮件）；同一期同一档只发一次。用户可在房贷页或通知设置里自行关闭。'),
      field(
        '启用还款提醒',
        m('input', {
          type: 'checkbox',
          checked: this.reminderEnabled,
          onchange: (e: any) => { this.reminderEnabled = !!e.target.checked; },
        })
      ),
      field(
        '提前天数（逗号分隔，如 7,1）',
        m('input.FormControl', {
          type: 'text',
          value: this.reminderDays,
          oninput: (e: any) => { this.reminderDays = e.target.value; },
        })
      ),
      m('button.Button.Button--primary', { type: 'button', disabled: this.busy, onclick: () => this.saveReminder() }, '保存提醒设置'),

      m('h3', { style: { marginTop: '24px' } }, '公积金额度试算参数（深圳规则）'),
      this.quotaNotice ? m('div.Alert.Alert--success', this.quotaNotice) : null,
      m('p', '前台额度试算按这些参数计算，政策调整时改这里即可，不用改代码。'),
      ...Object.keys(QUOTA_FIELDS).map((k) =>
        field(QUOTA_FIELDS[k], m('input.FormControl', {
          type: 'number', step: 'any', min: 0, value: this.quota['quota_' + k] ?? '',
          oninput: (e: any) => { this.quota['quota_' + k] = e.target.value; },
        }))
      ),
      m('button.Button.Button--primary', { type: 'button', disabled: this.busy, onclick: () => this.saveQuota() }, '保存额度参数'),

      m('h3', { style: { marginTop: '24px' } }, '参考利率'),
      this.rates
        ? m(
            'ul',
            Object.keys(RATE_KEYS).map((key) => {
              const r = this.rates[key];
              return m('li', r && r.rate !== null ? `${RATE_KEYS[key]}：${r.rate}%（${r.effective_date} 起${r.source ? '，来源：' + r.source : ''}）` : `${RATE_KEYS[key]}：暂无已生效利率`);
            })
          )
        : m('p', '加载中…'),
      m('p', '新增利率可填未来生效日期，到期前不会影响计算；同一类型同一日期重复提交会修正该条记录。'),
      field(
        '利率类型',
        m(
          'select.FormControl',
          {
            value: this.form.rate_key,
            onchange: (e: any) => {
              this.form.rate_key = e.target.value;
            },
          },
          Object.keys(RATE_KEYS).map((key) => m('option', { value: key }, RATE_KEYS[key]))
        )
      ),
      field(
        '利率（%）',
        m('input.FormControl', {
          type: 'number',
          step: '0.001',
          min: 0,
          value: this.form.rate_value,
          oninput: (e: any) => {
            this.form.rate_value = e.target.value;
          },
        })
      ),
      field(
        '生效日期',
        m('input.FormControl', {
          type: 'date',
          value: this.form.effective_date,
          oninput: (e: any) => {
            this.form.effective_date = e.target.value;
          },
        })
      ),
      field(
        '来源说明',
        m('input.FormControl', {
          type: 'text',
          placeholder: '如：央行公布 / 深圳公积金中心通知',
          value: this.form.source,
          oninput: (e: any) => {
            this.form.source = e.target.value;
          },
        })
      ),
      m('button.Button.Button--primary', { type: 'button', disabled: this.busy, onclick: () => this.submitRate() }, '保存利率'),
    ]);
  }
}

(app as any).initializers.add('leungking-mortgage-calc-admin', () => {
  (app as any).registry.for('leungking-mortgage-calc').registerPage(MortgageAdminPage);
});

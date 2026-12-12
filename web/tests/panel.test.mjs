import assert from 'node:assert/strict';
import test from 'node:test';
import { filterHistory } from '../src/lib/history.ts';
import { intervalLabel, recordCounts, recordState, serviceState } from '../src/lib/utils.ts';
import { displayType, matchesSearch } from '../src/pages/dns/records.ts';
import { toForm, toPayload, validate, tabForField } from '../src/pages/settings/form.ts';

const records = [
  { name: 'nas.example.com', outcome: 'unchanged', error: null },
  { name: 'lab.example.com', outcome: null, error: 'timeout' },
  { name: 'new.example.com', outcome: null, error: null },
];

test('记录统计与状态筛选一致，同步进行时保留上一次结果', () => {
  const counts = recordCounts(records);
  assert.deepEqual(counts, { all: 3, healthy: 1, warning: 1, idle: 1 });
  assert.deepEqual(
    records.map((record) => recordState(record).tone),
    ['healthy', 'warning', 'idle'],
  );
  for (const record of records) assert.equal(recordState(record, true).tone, 'syncing');
  assert.equal(serviceState({ records, running: true }, 'offline').tone, 'offline');
  assert.equal(serviceState({ records, running: false }, '').tone, 'warning');
});

test('域名筛选按匹配记录判定结果，IP 检测失败则整轮失败', () => {
  const runs = [{ records }, { records, error: 'offline' }];
  assert.equal(filterHistory(runs, '', 'failed').length, 2);
  assert.equal(filterHistory(runs, ' NAS ', 'failed').length, 1);
  const success = filterHistory(runs, 'nas.', 'success');
  assert.deepEqual(success[0].records, records.slice(0, 1));
  assert.equal(filterHistory(runs, 'missing', 'all').length, 0);
});

test('DNS 搜索支持标签和结构化数据，并区分隧道与普通 CNAME', () => {
  const alias = { name: 'app.example.com', type: 'CNAME', content: 'example.CFARGOTUNNEL.com.' };
  assert.equal(displayType(alias), '隧道');
  assert.equal(displayType({ ...alias, content: 'cfargotunnel.com.example.com' }), 'CNAME');
  assert.equal(matchesSearch({ ...alias, tags: ['Office'] }, 'office'), true);
  assert.equal(matchesSearch({ ...alias, data: { target: 'LOCAL' } }, 'local'), true);
  assert.equal(matchesSearch(alias, 'unrelated'), false);
});

const original = toForm({
  zone_id: 'a'.repeat(32),
  has_cloudflare_token: true,
  has_webhook_url: true,
  webhook_failure_threshold: 3,
  interval_seconds: 300,
  host: '127.0.0.1',
  port: 9876,
  domains: ['example.com'],
  trusted_proxies: [],
  ip_urls: [],
});

test('只修改同步域名时不提交原 Zone ID，也不清除现有配置', () => {
  const payload = toPayload({ ...original, domains: 'one.example.org，two.example.org' }, original);
  assert.deepEqual(payload.domains, ['one.example.org', 'two.example.org']);
  assert.equal(payload.zone_id, undefined);
  assert.equal(payload.clear_cloudflare_token, false);
  assert.equal(payload.clear_webhook_url, false);
  assert.deepEqual(validate(payload), {});
});

test('显式移除时丢弃替换值，显式清空 Zone ID 时保留空字符串', () => {
  const payload = toPayload(
    {
      ...original,
      zone_id: '',
      clear_cloudflare_token: true,
      cloudflare_token: 'draft',
      clear_webhook_url: true,
      webhook_url: 'draft',
    },
    original,
  );
  assert.equal(payload.zone_id, '');
  assert.equal(payload.cloudflare_token, '');
  assert.equal(payload.webhook_url, '');
});

test('设置异常定位到对应标签，整小时和非整分钟间隔显示正确', () => {
  const payload = toPayload(
    { ...original, interval_seconds: '59', port: '65536', webhook_url: 'invalid' },
    original,
  );
  const fields = Object.keys(validate(payload));
  assert.deepEqual(Object.fromEntries(fields.map((field) => [field, tabForField(field)])), {
    interval_seconds: 'ddns',
    port: 'network',
    webhook_url: 'notifications',
  });
  assert.equal(intervalLabel(3600), '1 小时');
  assert.equal(intervalLabel(300), '5 分钟');
  assert.equal(intervalLabel(90), '90 秒');
});

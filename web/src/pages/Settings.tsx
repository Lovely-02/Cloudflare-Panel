import '../styles/settings.css';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bell, CircleAlert, Cloud, LoaderCircle, Network, RotateCcw, Save } from 'lucide-react';
import { FormMessage, PageHeading, useConfirm } from '../components/UI';
import { fetchSettings, saveSettings } from '../lib/api';
import type { DdnsStatus, Notify, SettingsResponse } from '../types';
import { DdnsSection, NetworkSection, NotificationsSection } from './settings/Sections';
import {
  formatAddress,
  tabForField,
  toForm,
  toPayload,
  validate,
  type FieldErrors,
  type SettingsForm,
  type SettingsTab,
} from './settings/form';

interface SettingsProps {
  adminToken: string;
  status: DdnsStatus;
  onUnauthorized: () => void;
  onSaved: () => void;
  onSetup: () => void;
  notify: Notify;
  onDirtyChange: (dirty: boolean) => void;
}

const tabs = {
  ddns: { label: 'DDNS 同步', Icon: Cloud, Section: DdnsSection },
  network: { label: '网络访问', Icon: Network, Section: NetworkSection },
  notifications: { label: '同步通知', Icon: Bell, Section: NotificationsSection },
};

export function Settings({
  adminToken,
  status,
  onUnauthorized,
  onSaved,
  onSetup,
  notify,
  onDirtyChange,
}: SettingsProps) {
  const [original, setOriginal] = useState<SettingsForm | null>(null);
  const [draft, setDraft] = useState<SettingsForm | null>(null);
  const [tab, setTab] = useState<SettingsTab>('ddns');
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const lifetime = useRef<AbortController | null>(null);
  const confirm = useConfirm();
  const form = draft ?? original;
  const dirty =
    !!draft &&
    !!original &&
    (Object.keys(draft) as (keyof SettingsForm)[]).some((key) => draft[key] !== original[key]);
  const { Section } = tabs[tab];

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    const { signal } = controller;
    const load = async () => {
      setOriginal(null);
      setDraft(null);
      setError('');
      setFieldErrors({});
      setLoadError(false);
      try {
        const response = await fetchSettings(
          adminToken,
          AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        );
        if (signal.aborted) return;
        if (response.status === 401) return onUnauthorized();
        if (!response.ok) throw new Error('settings');
        const settings: SettingsResponse = await response.json();
        if (!signal.aborted) setOriginal(toForm(settings));
      } catch {
        if (!signal.aborted) setLoadError(true);
      }
    };
    void load();
    return () => controller.abort();
  }, [adminToken, onUnauthorized, revision]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    onDirtyChange(true);
    window.addEventListener('beforeunload', warn);
    return () => {
      onDirtyChange(false);
      window.removeEventListener('beforeunload', warn);
    };
  }, [dirty, onDirtyChange]);

  const update = <K extends keyof SettingsForm>(name: K, value: SettingsForm[K]) => {
    if (!form) return;
    setDraft({ ...form, [name]: value });
    setError('');
    const field = name === 'clear_webhook_url' ? 'webhook_url' : name;
    if (fieldErrors[field]) setFieldErrors({ ...fieldErrors, [field]: undefined });
  };

  const discard = () => {
    setDraft(null);
    setError('');
    setFieldErrors({});
    notify('info', '已放弃未保存的修改');
  };

  const openSetup = async () => {
    if (
      dirty &&
      !(await confirm({
        title: '打开配置向导？',
        description: '完成向导后会重新加载服务设置，当前未保存的修改将丢失。',
        confirmText: '继续配置',
      }))
    )
      return;
    onSetup();
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const signal = lifetime.current?.signal;
    if (!signal || !original || !draft || !dirty || saving) return;
    const payload = toPayload(draft, original);
    const errors = validate(payload);
    setFieldErrors(errors);
    const [firstError] = Object.keys(errors);
    if (firstError) {
      setTab(tabForField(firstError));
      const container = event.currentTarget;
      requestAnimationFrame(() => container.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }

    setSaving(true);
    setError('');
    try {
      const response = await saveSettings(
        adminToken,
        payload,
        AbortSignal.any([signal, AbortSignal.timeout(40000)]),
      );
      if (signal.aborted) return;
      if (response.status === 401) return onUnauthorized();
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        setError(failure?.message || '配置保存失败，请检查输入后重试。');
        return;
      }

      setDraft(null);
      if (payload.host !== original.host || payload.port !== Number(original.port)) {
        // The old endpoint may no longer accept requests after a listener change.
        setOriginal(
          toForm({
            ...payload,
            zone_id: payload.zone_id ?? (payload.clear_cloudflare_token ? '' : original.zone_id),
            has_cloudflare_token:
              !payload.clear_cloudflare_token &&
              (!!payload.cloudflare_token || original.has_cloudflare_token),
            has_webhook_url:
              !payload.clear_webhook_url && (!!payload.webhook_url || original.has_webhook_url),
          }),
        );
        const address = formatAddress(payload.host, payload.port);
        notify('info', '服务地址已变更', `正在监听 ${address}。若连接断开，请通过新地址访问。`);
      } else {
        notify('success', '配置已保存并生效');
        setRevision((value) => value + 1);
        onSaved();
      }
    } catch {
      if (!signal.aborted) setError('未收到保存结果。输入已保留，请刷新页面确认配置状态后再重试。');
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  };

  return (
    <main className="page settings-page">
      <PageHeading title="服务设置" description="管理 Cloudflare 连接、自动同步、网络访问和通知。" />
      <section className="panel settings-content">
        <nav className="settings-nav" aria-label="设置分类">
          {(Object.keys(tabs) as SettingsTab[]).map((id) => {
            const { Icon, label } = tabs[id];
            const hasErrors = Object.entries(fieldErrors).some(
              ([name, value]) => value && tabForField(name) === id,
            );
            return (
              <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
                <Icon size={16} />
                {label}
                {hasErrors && (
                  <CircleAlert className="settings-invalid" size={15} aria-label="存在输入错误" />
                )}
              </button>
            );
          })}
        </nav>
        {loadError ? (
          <div className="settings-load" role="alert">
            <CircleAlert className="settings-invalid" size={20} />
            无法读取配置，请检查服务连接后重试。
            <button className="button button-secondary" onClick={() => setRevision((value) => value + 1)}>
              重新加载
            </button>
          </div>
        ) : !form ? (
          <div className="settings-load" role="status">
            <LoaderCircle size={20} className="spin" />
            正在读取服务配置…
          </div>
        ) : (
          <form id="settings-form" onSubmit={save} noValidate>
            <fieldset className="settings-fields settings-columns" disabled={saving}>
              <Section
                form={form}
                errors={fieldErrors}
                update={update}
                onSetup={status.cloudflare_configured ? undefined : openSetup}
              />
            </fieldset>
            {error && <FormMessage>{error}</FormMessage>}
            <footer className="settings-form-footer">
              <span role="status" className={dirty ? 'settings-dirty' : undefined}>
                {dirty ? '有未保存的修改' : '保存后立即生效'}
              </span>
              <button
                type="button"
                className="button button-secondary"
                onClick={discard}
                disabled={!dirty || saving}
              >
                <RotateCcw size={16} />
                放弃修改
              </button>
              <button type="submit" className="button button-primary" disabled={!dirty || saving}>
                {saving ? <LoaderCircle className="spin" size={17} /> : <Save size={16} />}
                {saving ? '正在保存…' : '保存并应用'}
              </button>
            </footer>
          </form>
        )}
      </section>
    </main>
  );
}

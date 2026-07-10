import { useEffect, useMemo, useState } from 'react';
import { supabase, isConfigured } from './lib/supabase';

const STATUSES = [
  { key: 'new', label: 'Новый' },
  { key: 'in_progress', label: 'В работе' },
  { key: 'closed', label: 'Закрыт' },
];
const STATUS_LABEL = Object.fromEntries(STATUSES.map((s) => [s.key, s.label]));

const WEBHOOK_URL = import.meta.env.VITE_WEBHOOK_URL;

/** Уведомление юристу через n8n. Событие: created | status_changed. */
async function notify(event, payload) {
  if (!WEBHOOK_URL) return;
  try {
    await fetch(WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, ...payload }),
    });
  } catch (e) {
    console.warn('Уведомление не отправлено:', e.message);
  }
}

/** Приводит телефон к виду +7 (900) 123-45-67. Не-РФ формат оставляет как есть. */
function normalizePhone(raw) {
  let d = (raw || '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1);
  if (d.length === 10) d = '7' + d;
  if (d.length === 11 && d[0] === '7') {
    return `+7 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9, 11)}`;
  }
  return (raw || '').trim();
}

/** Форматирует телефон прямо во время ввода: +7 (900) 123-45-67.
 *  Не-РФ ввод (код не 7/8) оставляет как есть, чтобы не мешать. */
function formatPhoneLive(raw) {
  let d = (raw || '').replace(/\D/g, '');
  if (!d) return '';
  if (d[0] === '8') d = '7' + d.slice(1);
  else if (d[0] === '9' && d.length <= 10) d = '7' + d;
  if (d[0] !== '7') return raw; // иностранный номер — не трогаем
  const p = d.slice(1, 11); // до 10 цифр после кода страны
  let out = '+7';
  if (p.length > 0) out += ' (' + p.slice(0, 3);
  if (p.length >= 3) out += ')';
  if (p.length > 3) out += ' ' + p.slice(3, 6);
  if (p.length > 6) out += '-' + p.slice(6, 8);
  if (p.length > 8) out += '-' + p.slice(8, 10);
  return out;
}

const telHref = (phone) => `tel:${(phone || '').replace(/[^\d+]/g, '')}`;

const formatDate = (iso) =>
  new Date(iso).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });

const formatDateTime = (iso) =>
  new Date(iso).toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
  });

/* ─── Стадии: сегментный переключатель в карточке дела ─── */
function StageSwitch({ value, onChange, disabled }) {
  return (
    <div className="stages" role="group" aria-label="Стадия дела">
      {STATUSES.map((s) => {
        const current = s.key === value;
        return (
          <button
            key={s.key}
            type="button"
            className={`stages__btn ${current ? 'is-current' : ''}`}
            data-status={s.key}
            disabled={disabled || current}
            aria-current={current ? 'step' : undefined}
            onClick={() => onChange(s.key)}
            title={current ? `Сейчас: ${s.label}` : `Перевести в «${s.label}»`}
          >
            {s.label}
          </button>
        );
      })}
    </div>
  );
}

/* ─── Карточка дела: правка ФИО/телефона/заметки/срока + история стадий ─── */
function CaseDrawer({ client, onClose, onSaved, onStatus, onArchive, onDelete }) {
  const [form, setForm] = useState({
    name: client.name,
    phone: client.phone,
    note: client.note || '',
    due_date: client.due_date || '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState(null); // null=грузим, 'unavailable', []=пусто, [...]=есть
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { data, error } = await supabase
        .from('case_events')
        .select('status, created_at')
        .eq('client_id', client.id)
        .order('created_at', { ascending: true });
      if (!alive) return;
      setHistory(error ? 'unavailable' : data);
    })();
    return () => { alive = false; };
  }, [client.id]);

  const dirty =
    form.name.trim() !== client.name ||
    form.phone.trim() !== (client.phone || '') ||
    form.note.trim() !== (client.note || '') ||
    (form.due_date || '') !== (client.due_date || '');

  async function save() {
    setError('');
    const name = form.name.trim();
    if (name.length < 2) return setError('Имя клиента — минимум два символа.');
    const phone = normalizePhone(form.phone);
    if (phone.length < 5) return setError('Укажите телефон.');

    setSaving(true);
    const patch = { name, phone, note: form.note.trim() || null, due_date: form.due_date || null };
    const { data, error } = await supabase
      .from('clients').update(patch).eq('id', client.id).select().single();
    setSaving(false);
    if (error) return setError(`Не сохранилось: ${error.message}`);
    onSaved(data);
  }

  return (
    <div className="drawer-backdrop" onMouseDown={onClose}>
      <aside className="drawer" role="dialog" aria-label={`Дело: ${client.name}`} onMouseDown={(e) => e.stopPropagation()}>
        <header className="drawer__head">
          <div>
            <p className="drawer__kicker">ДЕЛО</p>
            <h2>{client.name}</h2>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Закрыть">✕</button>
        </header>

        <div className="drawer__body">
          <label className="field">
            Имя клиента
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="off" />
          </label>
          <label className="field">
            Телефон
            <input
              type="tel"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: formatPhoneLive(e.target.value) })}
              onBlur={(e) => setForm((f) => ({ ...f, phone: normalizePhone(e.target.value) }))}
              autoComplete="off"
            />
          </label>
          <label className="field">
            Срок по делу
            <input type="date" value={form.due_date || ''} onChange={(e) => setForm({ ...form, due_date: e.target.value })} />
          </label>
          <label className="field">
            Заметка
            <textarea rows={3} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Суть обращения, договорённости, следующий шаг…" />
          </label>

          {error && <p className="drawer__error" role="alert">{error}</p>}
          <button type="button" className="btn btn--primary" onClick={save} disabled={saving || !dirty}>
            {saving ? 'Сохраняю…' : dirty ? 'Сохранить' : 'Сохранено'}
          </button>

          <div>
            <span className="drawer__label">Стадия дела</span>
            <StageSwitch value={client.status} onChange={(s) => onStatus(client, s)} />
          </div>

          <div>
            <span className="drawer__label">История стадий</span>
            {history === null ? (
              <p className="drawer__muted">Загружаю…</p>
            ) : history === 'unavailable' ? (
              <p className="drawer__muted">История появится после миграции БД (таблица case_events).</p>
            ) : history.length === 0 ? (
              <p className="drawer__muted">Событий пока нет.</p>
            ) : (
              <ol className="timeline">
                {history.map((h, i) => (
                  <li key={i} className="timeline__item" data-status={h.status}>
                    <span className="timeline__dot" aria-hidden="true" />
                    <span className="timeline__label">{STATUS_LABEL[h.status] || h.status}</span>
                    <span className="timeline__time">{formatDateTime(h.created_at)}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div className="drawer__foot">
            {client.archived_at ? (
              <button type="button" className="btn btn--ghost" onClick={() => onArchive(client, false)}>Вернуть из архива</button>
            ) : (
              <button type="button" className="btn btn--ghost" onClick={() => onArchive(client, true)}>В архив</button>
            )}
            {confirmDelete ? (
              <span className="confirm-inline">
                Удалить безвозвратно?
                <button type="button" className="btn btn--danger" onClick={() => onDelete(client)}>Да, удалить</button>
                <button type="button" className="btn btn--ghost" onClick={() => setConfirmDelete(false)}>Отмена</button>
              </span>
            ) : (
              <button type="button" className="btn btn--danger-ghost" onClick={() => setConfirmDelete(true)}>Удалить дело</button>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}

export default function App() {
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [form, setForm] = useState({ name: '', phone: '' });
  const [view, setView] = useState('active'); // active | archived
  const [intakeOpen, setIntakeOpen] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [confirmClose, setConfirmClose] = useState(null); // { client }

  useEffect(() => {
    if (!isConfigured) {
      setLoadError('База не подключена. Задайте VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY и пересоберите проект.');
      setLoading(false);
      return;
    }
    (async () => {
      const { data, error } = await supabase.from('clients').select('*').order('created_at', { ascending: false });
      if (error) setLoadError(`Список дел не загрузился: ${error.message}. Обновите страницу.`);
      else setClients(data);
      setLoading(false);
    })();
  }, []);

  const active = useMemo(() => clients.filter((c) => !c.archived_at), [clients]);
  const archived = useMemo(() => clients.filter((c) => c.archived_at), [clients]);
  const visible = view === 'archived' ? archived : active;

  const counts = useMemo(
    () => STATUSES.reduce((acc, s) => ((acc[s.key] = active.filter((c) => c.status === s.key).length), acc), {}),
    [active]
  );

  const nearest = useMemo(() => {
    const withDue = active
      .filter((c) => c.due_date && c.status !== 'closed')
      .sort((a, b) => a.due_date.localeCompare(b.due_date));
    return withDue[0] || null;
  }, [active]);

  const openClient = clients.find((c) => c.id === openId) || null;
  const upsertLocal = (row) => setClients((prev) => prev.map((c) => (c.id === row.id ? { ...c, ...row } : c)));

  async function addClient(e) {
    e.preventDefault();
    setFormError('');
    const name = form.name.trim();
    if (name.length < 2) return setFormError('Введите имя клиента — минимум два символа.');
    const phone = normalizePhone(form.phone);
    if (phone.length < 5) return setFormError('Введите телефон, по которому вы свяжетесь с клиентом.');

    setSaving(true);
    const { data, error } = await supabase.from('clients').insert({ name, phone }).select().single();
    setSaving(false);
    if (error) return setFormError(`Клиент не сохранён: ${error.message}`);

    setClients((prev) => [data, ...prev]);
    setForm({ name: '', phone: '' });
    setIntakeOpen(false);
    notify('created', { name: data.name, phone: data.phone, status: data.status, created_at: data.created_at });
  }

  async function applyStatus(client, status) {
    const previous = clients;
    setBusyId(client.id);
    setClients((prev) => prev.map((c) => (c.id === client.id ? { ...c, status } : c)));
    const { error } = await supabase.from('clients').update({ status }).eq('id', client.id);
    setBusyId(null);
    if (error) {
      setClients(previous);
      setLoadError(`Стадия не изменилась: ${error.message}`);
      return;
    }
    notify('status_changed', { name: client.name, phone: client.phone, status, prev: client.status });
  }

  // Переход в «Закрыт» требует подтверждения.
  function requestStatus(client, status) {
    if (status === 'closed') setConfirmClose({ client });
    else applyStatus(client, status);
  }

  async function archiveClient(client, flag) {
    const archived_at = flag ? new Date().toISOString() : null;
    upsertLocal({ id: client.id, archived_at });
    const { error } = await supabase.from('clients').update({ archived_at }).eq('id', client.id);
    if (error) {
      upsertLocal({ id: client.id, archived_at: client.archived_at ?? null });
      setLoadError(`Не удалось изменить архив: ${error.message}`);
    } else {
      setOpenId(null);
    }
  }

  async function deleteClient(client) {
    const previous = clients;
    setClients((prev) => prev.filter((c) => c.id !== client.id));
    setOpenId(null);
    const { error } = await supabase.from('clients').delete().eq('id', client.id);
    if (error) {
      setClients(previous);
      setLoadError(`Не удалось удалить: ${error.message}`);
    }
  }

  return (
    <div className="shell">
      {/* ── Сайдбар ── */}
      <aside className="sidebar">
        <div className="sidebar__brand">
          <span className="sidebar__mark" aria-hidden="true">П</span>
          <div>
            <h1>Доступное Право</h1>
            <p>кабинет юриста</p>
          </div>
        </div>

        <nav className="sidebar__nav">
          <button type="button" className={`sidebar__navitem ${view === 'active' ? 'is-active' : ''}`} onClick={() => setView('active')}>
            Дела в работе <span className="sidebar__navcount">{active.length}</span>
          </button>
          <button type="button" className={`sidebar__navitem ${view === 'archived' ? 'is-active' : ''}`} onClick={() => setView('archived')}>
            Архив <span className="sidebar__navcount">{archived.length}</span>
          </button>
        </nav>

        <div className="sidebar__stages">
          <h2>СТАДИИ</h2>
          {STATUSES.map((s) => (
            <div key={s.key} className="sidebar__stage" data-status={s.key}>
              <span className="sidebar__dot" aria-hidden="true" />
              {s.key === 'new' ? 'Новые' : s.key === 'closed' ? 'Закрыты' : s.label}
              <span className="sidebar__stagecount">{counts[s.key]}</span>
            </div>
          ))}
          <div className="sidebar__bar" aria-hidden="true">
            {STATUSES.map((s) =>
              counts[s.key] ? <span key={s.key} data-status={s.key} style={{ flexGrow: counts[s.key] }} /> : null
            )}
          </div>
        </div>
      </aside>

      {/* ── Контент ── */}
      <main className="content">
        <div className="content__head">
          <div>
            <h1>{view === 'archived' ? 'Архив' : 'Дела в работе'}</h1>
            <p className="content__sub">
              {view === 'archived'
                ? 'Завершённые и убранные из работы дела'
                : nearest
                  ? `Ближайший срок — ${formatDate(nearest.due_date)}, ${nearest.name.split(' ')[0]}`
                  : 'Сроков по делам нет'}
            </p>
          </div>
          {view === 'active' && (
            <button type="button" className="btn btn--primary" onClick={() => setIntakeOpen((v) => !v)}>
              {intakeOpen ? 'Скрыть форму' : '+ Новое дело'}
            </button>
          )}
        </div>

        {intakeOpen && view === 'active' && (
          <form className="intake" onSubmit={addClient} noValidate>
            <div className="intake__row">
              <label>
                Имя клиента
                <input type="text" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Смирнова Анна Петровна" autoComplete="off" />
              </label>
              <label className="intake__phone">
                Телефон
                <input type="tel" value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: formatPhoneLive(e.target.value) })}
                  onBlur={(e) => setForm((f) => ({ ...f, phone: normalizePhone(e.target.value) }))}
                  placeholder="+7 900 123-45-67" autoComplete="off" />
              </label>
              <button type="submit" className="btn btn--primary" disabled={saving || !isConfigured}>
                {saving ? 'Сохраняю…' : 'Завести дело'}
              </button>
            </div>
            {formError && <p className="intake__error" role="alert">{formError}</p>}
            <p className="intake__hint">Дело откроется со стадией «Новый». Юрист получит уведомление в Telegram.</p>
          </form>
        )}

        {loadError && <p className="cases__error" role="alert">{loadError}</p>}

        {loading ? (
          <p className="cases__state">Загружаю дела…</p>
        ) : visible.length === 0 && !loadError ? (
          <p className="cases__state">{view === 'archived' ? 'Архив пуст.' : 'Дел пока нет. Нажмите «+ Новое дело».'}</p>
        ) : (
          <div className="cases" aria-label="Список клиентов">
            {visible.map((c) => (
              <button key={c.id} type="button" className="case" onClick={() => setOpenId(c.id)} disabled={busyId === c.id} title="Открыть дело">
                <div>
                  <p className="case__name">{c.name}</p>
                  {c.note && <p className="case__note" title={c.note}>{c.note}</p>}
                </div>
                <a className="case__phone" href={telHref(c.phone)} onClick={(e) => e.stopPropagation()}>{c.phone}</a>
                <span className={`case__due ${c.due_date && c.status !== 'closed' ? 'is-soon' : ''}`}>
                  {c.due_date ? formatDate(c.due_date) : '—'}
                </span>
                <span className="badge" data-status={c.status}>{STATUS_LABEL[c.status]}</span>
              </button>
            ))}
          </div>
        )}
      </main>

      {openClient && (
        <CaseDrawer
          client={openClient}
          onClose={() => setOpenId(null)}
          onSaved={(row) => upsertLocal(row)}
          onStatus={(client, s) => requestStatus(client, s)}
          onArchive={archiveClient}
          onDelete={deleteClient}
        />
      )}

      {confirmClose && (
        <div className="confirm-backdrop" onMouseDown={() => setConfirmClose(null)}>
          <div className="confirm" role="alertdialog" aria-label="Закрыть дело" onMouseDown={(e) => e.stopPropagation()}>
            <h3>Закрыть дело?</h3>
            <p>Дело «{confirmClose.client.name}» перейдёт в стадию «Закрыт». Стадию можно будет вернуть.</p>
            <div className="confirm__actions">
              <button type="button" className="btn btn--ghost" onClick={() => setConfirmClose(null)}>Отмена</button>
              <button type="button" className="btn btn--primary" onClick={() => { applyStatus(confirmClose.client, 'closed'); setConfirmClose(null); }}>Закрыть дело</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

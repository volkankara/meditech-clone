'use client';
import { useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, Workflow } from 'lucide-react';
import { errorMessage, formatDateTime, type ApiClient } from '../portal-ui';
import { postJson } from './shared';

type Brief = { id: number; version: number; name: string };
type Run = {
  id: string;
  name: string;
  templateVersion: number;
  status: 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  position: number;
  assignedAt: string;
  assignedBy: { displayName: string };
  reason: string | null;
  steps: {
    position: number;
    label: string;
    reader: { displayName: string } | null;
    acknowledgedAt: string | null;
  }[];
};
type State = {
  run: Run | null;
  past: Run[];
  current: boolean;
  editable: boolean;
  canAssign: boolean;
  canCancel: boolean;
  canAck: boolean;
  templates: Brief[];
  warning: string;
};
function Steps({ run }: { run: Run }) {
  return (
    <ol className="dms-reading-steps">
      {run.steps.map((s) => (
        <li
          key={s.position}
          data-current={(run.status === 'ACTIVE' && run.position === s.position) || undefined}
        >
          <b>{s.label}</b>
          <span>
            {s.acknowledgedAt
              ? (s.reader?.displayName ?? 'Kullanıcı') + ' · ' + formatDateTime(s.acknowledgedAt)
              : run.status === 'CANCELLED'
                ? 'İptal edildi'
                : s.position === run.position
                  ? 'Okuma teyidi bekleniyor'
                  : 'Sırada'}
          </span>
        </li>
      ))}
    </ol>
  );
}
export function ReadingFlowPanel({
  id,
  versionId,
  sequence,
  api,
}: {
  id: string;
  versionId: string;
  sequence: number;
  api: ApiClient;
}) {
  const [state, setState] = useState<State | null>(null),
    [failure, fail] = useState(''),
    [note, tell] = useState(''),
    [busy, wait] = useState(false),
    [selection, select] = useState(''),
    [reason, setReason] = useState(''),
    [cancel, setCancel] = useState(false),
    [counter, reload] = useState(0);
  const path = '/api/dms/documents/' + id + '/reading-flow';
  useEffect(() => {
    const controller = new AbortController();
    api<State>(path + '?versionId=' + encodeURIComponent(versionId), { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setState(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setState(null);
          fail(errorMessage(e));
        }
      });
    return () => controller.abort();
  }, [api, path, versionId, counter]);
  async function send(action: 'assign' | 'ack' | 'cancel') {
    if (busy || !state) return;
    const tpl = state.templates.find((t) => t.id === Number(selection)),
      run = state.run;
    if (action === 'assign' ? !tpl : !run) return;
    wait(true);
    fail('');
    tell('');
    try {
      await postJson(
        api,
        path + '/' + action,
        action === 'assign'
          ? { versionId, template: tpl!.id, version: tpl!.version }
          : {
              versionId,
              runId: run!.id,
              position: run!.position,
              ...(action === 'cancel' ? { reason } : {}),
            },
      );
      tell(
        action === 'assign'
          ? 'Akış belge sürümüne atandı.'
          : action === 'ack'
            ? 'Okuma teyidiniz kaydedildi.'
            : 'Akış iptal edildi.',
      );
      setCancel(false);
      setReason('');
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      reload((v) => v + 1);
      wait(false);
    }
  }
  return (
    <section className="dms-panel dms-reading" aria-label="Belgenin okuma akışı">
      <div className="section-heading">
        <h3>
          <Workflow size={18} /> Okuma akışı · Sürüm {sequence}
        </h3>
        <button
          type="button"
          className="secondary-button"
          onClick={() => {
            fail('');
            reload((v) => v + 1);
          }}
          disabled={busy}
        >
          <RefreshCw size={14} />
          Yenile
        </button>
      </div>
      {failure && <p role="alert">{failure}</p>}
      {note && <p role="status">{note}</p>}
      {!state && !failure && <p role="status">Akış yükleniyor…</p>}
      {state && (
        <>
          {state.warning && <p role="alert">{state.warning}</p>}
          {!state.editable && <p>Bu belge sürümünün akış kaydı salt okunur.</p>}
          {state.run ? (
            <>
              <h4>
                {state.run.name} · Şablon v{state.run.templateVersion}
              </h4>
              <p>
                {state.run.assignedBy.displayName} tarafından atandı · {formatDateTime(state.run.assignedAt)}
              </p>
              <Steps run={state.run} />
              {state.run.status === 'COMPLETED' && <p role="status">Tüm adımlar tamamlandı.</p>}
              {state.canAck && (
                <button
                  type="button"
                  className="primary-button"
                  disabled={busy}
                  onClick={() => void send('ack')}
                >
                  <CheckCircle2 size={15} />
                  Okudum
                </button>
              )}
              {state.canCancel &&
                (cancel ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void send('cancel');
                    }}
                  >
                    <label>
                      İptal gerekçesi
                      <input
                        className="dms-input"
                        required
                        maxLength={500}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                      />
                    </label>
                    <button type="submit" className="secondary-button" disabled={busy || !reason.trim()}>
                      İptali onayla
                    </button>
                    <button type="button" className="secondary-button" onClick={() => setCancel(false)}>
                      Vazgeç
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    className="secondary-button"
                    onClick={() => setCancel(true)}
                  >
                    Akışı iptal et
                  </button>
                ))}
            </>
          ) : (
            <p>Bu belge sürümüne okuma akışı atanmamış.</p>
          )}
          {state.canAssign &&
            (state.templates.length ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void send('assign');
                }}
              >
                <label>
                  Yayımlanmış akış şablonu
                  <select
                    className="dms-input"
                    value={selection}
                    required
                    onChange={(e) => select(e.target.value)}
                  >
                    <option value="">Şablon seçin</option>
                    {state.templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} · v{t.version}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="primary-button" type="submit" disabled={busy || !selection}>
                  Akışı belgeye ata
                </button>
              </form>
            ) : (
              <p>Sistem Tanımları altında yayımlanmış akış şablonu yok.</p>
            ))}
          {state.past.length > 0 && (
            <details>
              <summary>İptal edilen atamalar ({state.past.length})</summary>
              {state.past.map((r) => (
                <div key={r.id}>
                  <b>
                    {r.name} · v{r.templateVersion}
                  </b>
                  <p>{r.reason}</p>
                  <Steps run={r} />
                </div>
              ))}
            </details>
          )}
        </>
      )}
    </section>
  );
}

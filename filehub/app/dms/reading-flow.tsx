'use client';
import { useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, Workflow } from 'lucide-react';
import { errorMessage, formatDateTime, type ApiClient } from '../portal-ui';
import { postJson } from './shared';

type Brief = { id: number; version: number; name: string; grantsAccess?: boolean };
type Run = {
  id: string;
  name: string;
  templateVersion: number;
  status: 'ACTIVE' | 'COMPLETED' | 'CANCELLED' | 'REJECTED';
  position: number;
  assignedAt: string;
  assignedBy: { displayName: string };
  reason: string | null;
  steps: {
    position: number;
    label: string;
    mode: 'ACK' | 'VIEW' | 'EDIT';
    decision: 'ACK' | 'APPROVED' | 'REJECTED' | null;
    decidedSequence: number | null;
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
  canDecide: boolean;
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
          {s.mode !== 'ACK' && (
            <small>{s.mode === 'EDIT' ? 'Düzenleme ve onay' : 'Görüntüleme ve onay'}</small>
          )}
          <span>
            {s.acknowledgedAt
              ? (s.decision === 'REJECTED' ? 'Reddetti · ' : s.decision === 'APPROVED' ? 'Onayladı · ' : '') +
                (s.reader?.displayName ?? 'Kullanıcı') +
                (s.decidedSequence ? ' · Sürüm ' + s.decidedSequence : '') +
                ' · ' +
                formatDateTime(s.acknowledgedAt)
              : run.status === 'CANCELLED'
                ? 'İptal edildi'
                : run.status === 'REJECTED'
                  ? 'Akış durdu'
                  : s.position === run.position
                    ? s.mode === 'ACK'
                      ? 'Okuma teyidi bekleniyor'
                      : 'Departman onayı bekleniyor'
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
  handoff,
}: {
  id: string;
  versionId: string;
  sequence: number;
  api: ApiClient;
  handoff: (message: string) => void;
}) {
  const [state, setState] = useState<State | null>(null),
    [failure, fail] = useState(''),
    [note, tell] = useState(''),
    [busy, wait] = useState(false),
    [selection, select] = useState(''),
    [reason, setReason] = useState(''),
    [cancel, setCancel] = useState(false),
    [reject, setReject] = useState(false),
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
  async function send(action: 'assign' | 'ack' | 'cancel' | 'approve' | 'reject') {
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
              ...(action === 'cancel' || action === 'reject' ? { reason } : {}),
            },
      );
      if (action === 'approve' || action === 'reject') {
        handoff(
          action === 'reject'
            ? 'Adım reddedildi. Akış durduruldu.'
            : run!.position === run!.steps.length
              ? 'Son adım onaylandı. Akış tamamlandı.'
              : 'Adım onaylandı. Belge sıradaki adıma geçti.',
        );
        return;
      }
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
    <section className="dms-panel dms-reading" aria-label="Belgenin iş akışı">
      <div className="section-heading">
        <h3>
          <Workflow size={18} /> Belge iş akışı · Sürüm {sequence}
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
              {state.canDecide && (
                <div className="dms-inline-actions start">
                  <button
                    type="button"
                    className="primary-button"
                    disabled={busy}
                    onClick={() => void send('approve')}
                  >
                    Adımı onayla
                  </button>
                  {reject ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void send('reject');
                      }}
                    >
                      <label>
                        Ret gerekçesi
                        <input
                          required
                          maxLength={500}
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                        />
                      </label>
                      <button disabled={busy || !reason.trim()}>Reddi kaydet</button>
                      <button
                        type="button"
                        onClick={() => {
                          setReject(false);
                          setReason('');
                        }}
                      >
                        Vazgeç
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => {
                        setReject(true);
                        setCancel(false);
                        setReason('');
                      }}
                    >
                      Adımı reddet
                    </button>
                  )}
                </div>
              )}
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
                    onClick={() => {
                      setCancel(true);
                      setReject(false);
                      setReason('');
                    }}
                  >
                    Akışı iptal et
                  </button>
                ))}
            </>
          ) : (
            <p>Bu belge sürümüne iş akışı atanmamış.</p>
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
                        {t.grantsAccess ? ' · Adım erişimi verir' : ''}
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
              <summary>Durdurulan atamalar ({state.past.length})</summary>
              {state.past.map((r) => (
                <div key={r.id}>
                  <b>
                    {r.name} · v{r.templateVersion}
                  </b>
                  <p>
                    {r.status === 'REJECTED' ? 'Reddedildi' : 'İptal edildi'} · {r.reason}
                  </p>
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

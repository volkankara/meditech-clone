'use client';
import { useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, Workflow } from 'lucide-react';
import { errorMessage, formatDateTime, type ApiClient } from '../portal-ui';
import { postJson } from './shared';
import { DirectAssignment, type Operation } from './direct-assignment';

type Brief = { id: number; version: number; name: string; grantsAccess?: boolean };
type Run = {
  id: string;
  name: string;
  templateVersion: number | null;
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
    incoming: { fromPosition: number }[];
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
  readyPositions: number[];
  myPositions: number[];
  directModes: Operation[];
  templates: Brief[];
  warning: string;
};
function Steps({ run, ready = [] }: { run: Run; ready?: number[] }) {
  return (
    <ol className="dms-reading-steps">
      {run.steps.map((s) => (
        <li
          key={s.position}
          data-current={(run.status === 'ACTIVE' && ready.includes(s.position)) || undefined}
        >
          <b>{s.label}</b>
          {s.incoming?.length > 1 && <small>Önceki kartlar · {s.incoming.map((edge) => run.steps.find((v) => v.position === edge.fromPosition)?.label).join(', ')}</small>}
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
                  : ready.includes(s.position)
                    ? s.mode === 'ACK'
                      ? 'Okuma teyidi bekleniyor'
                      : 'Onay bekleniyor'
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
  directRequest,
  handoff,
}: {
  id: string;
  versionId: string;
  sequence: number;
  api: ApiClient;
  directRequest: number;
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
    [position, choosePosition] = useState(0),
    [counter, reload] = useState(0);
  const path = '/api/dms/documents/' + id + '/reading-flow';
  useEffect(() => {
    const controller = new AbortController();
    api<State>(path + '?versionId=' + encodeURIComponent(versionId), { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setState({
          ...data,
          readyPositions: data.readyPositions ?? (data.run?.status === 'ACTIVE' ? [data.run.position] : []),
          myPositions: data.myPositions ?? (data.run && (data.canAck || data.canDecide) ? [data.run.position] : []),
          directModes: data.directModes ?? [],
        });
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setState(null);
          fail(errorMessage(e));
        }
      });
    return () => controller.abort();
  }, [api, path, versionId, counter]);
  const selectedPosition = state?.myPositions.includes(position) ? position : state?.myPositions[0];
  const card = state?.run?.steps.find((s) => s.position === selectedPosition);
  async function send(action: 'assign' | 'ack' | 'cancel' | 'approve' | 'reject') {
    if (busy || !state) return;
    const tpl = state.templates.find((t) => t.id === Number(selection)),
      run = state.run;
    if (action === 'assign' ? !tpl : !run) return;
    wait(true);
    fail('');
    tell('');
    try {
      const result = await postJson<{ completed?: boolean }>(
        api,
        path + '/' + action,
        action === 'assign'
          ? { versionId, template: tpl!.id, version: tpl!.version }
          : {
              versionId,
              runId: run!.id,
              position: action === 'cancel' ? run!.position : selectedPosition,
              ...(action === 'cancel' || action === 'reject' ? { reason } : {}),
            },
      );
      if (action === 'approve' || action === 'reject') {
        handoff(
          action === 'reject'
            ? 'Adım reddedildi. Akış durduruldu.'
            : (result.completed ?? (run!.steps.length === 1))
              ? 'Son adım onaylandı. Akış tamamlandı.'
              : 'Onayınız kaydedildi. Diğer kartların durumu güncellendi.',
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
              {directRequest > 0 && state.run.status === 'ACTIVE' && <p>Bu sürümde etkin bir atama var. Alıcıları değiştirmek için yetkiniz varsa mevcut atamayı gerekçeyle iptal edip yeniden atayabilirsiniz.</p>}
              {directRequest > 0 && state.run.status === 'COMPLETED' && <p>Bu sürümün kararları tamamlandı. Yeni atamayı yeni belge sürümünde yapabilirsiniz.</p>}
              <h4>
                {state.run.name}{state.run.templateVersion !== null && ' · Şablon v' + state.run.templateVersion}
              </h4>
              <p>
                {state.run.assignedBy.displayName} tarafından atandı · {formatDateTime(state.run.assignedAt)}
              </p>
              {state.readyPositions.length > 1 && <p><strong>{state.readyPositions.length} kart aynı anda işlem bekliyor.</strong></p>}
              <Steps run={state.run} ready={state.readyPositions} />
              {state.run.status === 'COMPLETED' && <p role="status">Tüm adımlar tamamlandı.</p>}
              {state.myPositions.length > 1 && <label>Karar verilecek kart
                <select aria-label="Karar verilecek kart" value={selectedPosition} onChange={(e) => { choosePosition(Number(e.target.value)); setReject(false); setReason(''); }}>
                  {state.run.steps.filter((s) => state.myPositions.includes(s.position)).map((s) => <option key={s.position} value={s.position}>{s.position}. {s.label}</option>)}
                </select></label>}
              {card && card.mode !== 'ACK' && (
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
              {card?.mode === 'ACK' && (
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
          {state.canAssign && state.directModes.length > 0 && <DirectAssignment key={id + versionId + ':' + directRequest} initiallyOpen={directRequest > 0} api={api} path={path} versionId={versionId} modes={state.directModes}
            saved={() => { tell('Seçilen kişilere atama yapıldı.'); reload((v) => v + 1); }} />}
          {state.past.length > 0 && (
            <details>
              <summary>Durdurulan atamalar ({state.past.length})</summary>
              {state.past.map((r) => (
                <div key={r.id}>
                  <b>
                    {r.name}{r.templateVersion !== null && ' · v' + r.templateVersion}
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

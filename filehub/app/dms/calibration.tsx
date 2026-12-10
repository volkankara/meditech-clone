"use client";
import { useState, type FormEvent } from "react";
import { formatCalendarDate, type ApiClient } from "../portal-ui";
import { postJson, type SpaceOption } from "./shared";
import { useQualityChange, useQualityData } from "./quality-hooks";

type Device = {
  id: string;
  spaceId: string;
  name: string;
  serial: string;
  location: string;
  ownerId: string;
  unit: string;
  lowerLimit: string;
  upperLimit: string;
  intervalDays: number;
  dueOn: string;
  expired: boolean;
  usage: "HOLD" | "PENDING" | "USE";
};
type Options = {
  canCreate: boolean;
  users: { id: string; displayName: string }[];
  versions: { id: string; title: string; sequence: number }[];
};
type Detail = Device & {
  owner: { displayName: string; username: string };
  calibrations: {
    id: string;
    value: string;
    measuredOn: string;
    nextDueOn: string;
    withinLimits: boolean;
    useDecision: string;
    note: string;
    actor: { username: string };
    evidenceDocument: { id: string; sequence: number; document: { id: string; title: string } } | null;
    qualityCase: { id: string; number: number } | null;
  }[];
};
const usage = { HOLD: "Kullanım dışı", PENDING: "İlk kalibrasyon bekliyor", USE: "Kullanıma uygun" };
const fields = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget));
};
export function DeviceRegister({
  api,
  spaces,
  selected,
  select,
  open,
}: {
  api: ApiClient;
  spaces: SpaceOption[];
  selected: string;
  select: (v: string) => void;
  open: (id: string) => void;
}) {
  const space = spaces.find((s) => s.id === selected) ?? spaces[0];
  const [expired, setExpired] = useState(false);
  const [draft, setDraft] = useState("");
  const options = useQualityData<Options>(api, space ? "/api/quality/options?spaceId=" + space.id : "");
  const list = useQualityData<Device[]>(
    api,
    space ? `/api/quality/devices?spaceId=${space.id}&expired=${expired ? "1" : "0"}` : "",
  );
  const { run, busy, error } = useQualityChange(list.refresh);
  if (!space) return null;
  return (
    <section className="management-card dms-panel quality-panel">
      <h2>Cihaz ve kalibrasyon</h2>
      <div className="dms-inline-actions">
        <label>
          Cihaz alanı{" "}
          <select
            className="dms-select"
            value={space.id}
            onChange={(e) => {
              select(e.target.value);
              setDraft("");
            }}
          >
            {spaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input type="checkbox" checked={expired} onChange={(e) => setExpired(e.target.checked)} /> Süresi geçen
          cihazlar
        </label>
        {options.data?.canCreate && !draft && (
          <button className="secondary-button" onClick={() => setDraft(crypto.randomUUID())}>
            Cihaz ekle
          </button>
        )}
      </div>
      {(error || list.error || options.error) && <p role="alert">{error || list.error || options.error}</p>}
      {draft && (
        <form
          className="dms-form-grid"
          onSubmit={(e) => {
            const f = fields(e);
            void run(async () => {
              await postJson(api, "/api/quality/devices", {
                ...f,
                id: draft,
                spaceId: space.id,
                lowerLimit: Number(f.lowerLimit),
                upperLimit: Number(f.upperLimit),
                intervalDays: Number(f.intervalDays),
              });
              open(draft);
              setDraft("");
            });
          }}
        >
          <label>
            Cihaz adı
            <input name="name" required maxLength={160} />
          </label>
          <label>
            Seri numarası
            <input name="serial" required maxLength={100} />
          </label>
          <label>
            Cihaz konumu
            <input name="location" required maxLength={160} />
          </label>
          <label>
            Cihaz sorumlusu
            <select name="ownerId" required defaultValue="">
              <option value="">Seçin</option>
              {options.data?.users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName}
                </option>
              ))}
            </select>
          </label>
          <label>
            Ölçü birimi
            <input name="unit" required maxLength={40} />
          </label>
          <label>
            Alt ölçüm limiti
            <input name="lowerLimit" type="number" step="any" required />
          </label>
          <label>
            Üst ölçüm limiti
            <input name="upperLimit" type="number" step="any" required />
          </label>
          <label>
            Kalibrasyon aralığı (gün)
            <input name="intervalDays" type="number" min="1" max="3650" required />
          </label>
          <label>
            İlk kalibrasyon tarihi
            <input name="firstDueOn" type="date" required />
          </label>
          <div>
            <button className="primary-button" disabled={busy}>
              Cihazı kaydet
            </button>{" "}
            <button type="button" className="text-button" onClick={() => setDraft("")}>
              Vazgeç
            </button>
          </div>
        </form>
      )}
      {list.data?.length === 0 && <p>Seçimle eşleşen cihaz yok.</p>}
      {list.data?.map((d) => (
        <div className="quality-reading" key={d.id}>
          <button className="text-button" onClick={() => open(d.id)}>
            {d.name} · {d.serial}
          </button>
          <span>
            {usage[d.usage]} · {formatCalendarDate(d.dueOn)}
            {d.expired && " · Süresi geçti"}
          </span>
        </div>
      ))}
    </section>
  );
}

export function DeviceDetail({
  api,
  id,
  back,
  openCase,
  openDocument,
}: {
  api: ApiClient;
  id: string;
  back: (space?: string) => void;
  openCase: (id: string) => void;
  openDocument: (id: string, version: string) => void;
}) {
  const path = "/api/quality/devices/" + id,
    detail = useQualityData<Detail>(api, path),
    d = detail.data;
  const opt = useQualityData<Options>(api, d ? "/api/quality/options?spaceId=" + d.spaceId : "");
  const { run, busy, error } = useQualityChange(detail.refresh);
  const [measurement, setMeasurement] = useState(""),
    [source, setSource] = useState("");
  return (
    <section className="management-card dms-panel quality-panel">
      <button className="text-button" onClick={() => back(d?.spaceId)}>
        Cihaz listesine dön
      </button>
      {(error || detail.error || opt.error) && <p role="alert">{error || detail.error || opt.error}</p>}
      {d && (
        <>
          <h2>
            {d.name} · {d.serial}
          </h2>
          <p>
            {d.location} · {d.owner.displayName} ({d.owner.username})
          </p>
          <p>
            Limit {d.lowerLimit}–{d.upperLimit} {d.unit} · {d.intervalDays} günde bir · Sonraki kalibrasyon{" "}
            {formatCalendarDate(d.dueOn)}
          </p>
          <p>
            {usage[d.usage]}
            {d.expired && " · Süresi geçti"}
          </p>
          {opt.data?.canCreate && !measurement && (
            <button className="secondary-button" onClick={() => setMeasurement(crypto.randomUUID())}>
              Kalibrasyon gir
            </button>
          )}
          {measurement && (
            <form
              className="dms-form-grid"
              onSubmit={(e) => {
                const f = fields(e);
                void run(
                  () => postJson(api, path + "/calibrations", { ...f, id: measurement, value: Number(f.value) }),
                  () => setMeasurement(""),
                );
              }}
            >
              <label>
                Ölçüm tarihi
                <input name="measuredOn" type="date" required />
              </label>
              <label>
                Ölçüm sonucu ({d.unit})<input name="value" type="number" step="any" required />
              </label>
              <label>
                Kullanım kararı
                <select name="useDecision">
                  <option value="USE">Kullanıma uygun</option>
                  <option value="HOLD">Kullanım dışı</option>
                </select>
              </label>
              <label>
                Yayımlanmış sertifika sürümü
                <select name="certificateId" required defaultValue="">
                  <option value="">Sertifika seçin</option>
                  {opt.data?.versions.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title} · Sürüm {v.sequence}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Kalibrasyon notu
                <textarea name="note" maxLength={1500} required />
              </label>
              <div>
                <button className="primary-button" disabled={busy}>
                  Ölçümü kaydet
                </button>{" "}
                <button type="button" className="text-button" onClick={() => setMeasurement("")}>
                  Vazgeç
                </button>
              </div>
            </form>
          )}
          <h3>Kalibrasyon geçmişi</h3>
          {!d.calibrations.length && <p>Henüz ölçüm girilmedi.</p>}
          {d.calibrations.map((c) => (
            <article className="dms-version-card" key={c.id}>
              <strong>
                {formatCalendarDate(c.measuredOn)} · {c.value} {d.unit}
              </strong>
              <p>
                {c.withinLimits ? "Limit içinde" : "Limit dışı"} ·{" "}
                {c.useDecision === "USE" ? "Kullanıma uygun" : "Kullanım dışı"} · {c.actor.username}
              </p>
              <p>{c.note}</p>
              {c.evidenceDocument && (
                <button
                  className="text-button"
                  onClick={() => openDocument(c.evidenceDocument!.document.id, c.evidenceDocument!.id)}
                >
                  {c.evidenceDocument.document.title} · Sürüm {c.evidenceDocument.sequence}
                </button>
              )}
              {c.qualityCase ? (
                <button className="text-button" onClick={() => openCase(c.qualityCase!.id)}>
                  DÖF-{c.qualityCase.number} kaydını aç
                </button>
              ) : (
                !c.withinLimits &&
                opt.data?.canCreate && (
                  <button className="text-button" onClick={() => setSource(c.id)}>
                    Ölçümden DÖF aç
                  </button>
                )
              )}
              {source === c.id && !c.qualityCase && (
                <form
                  className="dms-form-grid"
                  onSubmit={(e) => {
                    const f = fields(e);
                    void run(async () => {
                      const record = await postJson<{ id: string }>(
                        api,
                        "/api/quality/calibrations/" + c.id + "/case",
                        f,
                      );
                      openCase(record.id);
                    });
                  }}
                >
                  <label>
                    DÖF sorumlusu
                    <select name="ownerId" defaultValue={d.ownerId}>
                      {opt.data?.users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    DÖF hedef tarihi
                    <input type="date" name="dueAt" required />
                  </label>
                  <button className="secondary-button" disabled={busy}>
                    Bağlantılı DÖF oluştur
                  </button>
                </form>
              )}
            </article>
          ))}
        </>
      )}
    </section>
  );
}

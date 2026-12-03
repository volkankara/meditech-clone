"use client";
import { useState, type FormEvent } from "react";
import type { CompanySnapshot } from "../../server/dms/company-snapshot";
import { complaintToday } from "../../server/dms/complaints";
import {
  scoreSupplier,
  supplierDecisions,
  type Criterion,
  type SupplierDecision,
} from "../../server/dms/supplier-quality";
import { formatCalendarDate, type ApiClient } from "../portal-ui";
import { ErpCompanyPicker } from "./erp-company-picker";
import { postJson, type SpaceOption } from "./shared";
import { useQualityChange, useQualityData } from "./quality-hooks";

type Rubric = {
  id: string;
  version: number;
  validFrom: string;
  approveAt: number;
  conditionAt: number;
  criteria: Criterion[];
};
type Supplier = { id: string; name: string; code: string; spaceId: string; erpCompanyId: string | null };
type Source = { id: string; number: number; title: string };
type History = {
  id: string;
  periodStart: string;
  periodEnd: string;
  decidedOn: string;
  decision: SupplierDecision;
  hundredths: number;
  scores: number[];
  rubric: Rubric;
  note: string;
  sources: Source[];
};
type Register = {
  suppliers: Supplier[];
  rubrics: Rubric[];
  approved: { id: string; name: string; code: string; hundredths: number }[];
  canWrite: boolean;
  canManageRules: boolean;
};
const root = "/api/quality/suppliers";
const scoreText = (hundredths: number) => (hundredths / 100).toLocaleString("tr-TR", { maximumFractionDigits: 2 });
function formData(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return new FormData(e.currentTarget);
}

function RubricForm({ api, spaceId, done }: { api: ApiClient; spaceId: string; done: () => void }) {
  const [id] = useState(() => crypto.randomUUID());
  const [criteria, setCriteria] = useState<Criterion[]>([
    { label: "Ürün kalitesi", weight: 60 },
    { label: "Zamanında teslim", weight: 40 },
  ]);
  const { run, busy, error } = useQualityChange(() => {});
  const update = (i: number, patch: Partial<Criterion>) =>
    setCriteria((rows) => rows.map((c, index) => (index === i ? { ...c, ...patch } : c)));
  return (
    <form
      className="dms-form-grid"
      onSubmit={(e) => {
        const f = formData(e);
        void run(
          () =>
            postJson(api, "/api/quality/supplier-rubrics", {
              id,
              spaceId,
              criteria,
              validFrom: f.get("validFrom"),
              approveAt: Number(f.get("approveAt")),
              conditionAt: Number(f.get("conditionAt")),
            }),
          done,
        );
      }}
    >
      <h3>Yeni ölçüt sürümü</h3>
      {error && <p role="alert">{error}</p>}
      <label>
        Yürürlük tarihi
        <input type="date" name="validFrom" required defaultValue={complaintToday()} />
      </label>
      {criteria.map((c, i) => (
        <div key={i} className="dms-inline-actions">
          <label>
            Ölçüt {i + 1}
            <input required value={c.label} maxLength={100} onChange={(e) => update(i, { label: e.target.value })} />
          </label>
          <label>
            Ağırlık {i + 1} (%)
            <input
              required
              type="number"
              min="1"
              max="100"
              value={c.weight || ""}
              onChange={(e) => update(i, { weight: Number(e.target.value) })}
            />
          </label>
          {criteria.length > 1 && (
            <button
              type="button"
              className="text-button"
              onClick={() => setCriteria((rows) => rows.filter((_, j) => j !== i))}
            >
              Ölçütü kaldır
            </button>
          )}
        </div>
      ))}
      {criteria.length < 20 && (
        <button
          type="button"
          className="text-button"
          onClick={() => setCriteria((rows) => [...rows, { label: "", weight: 0 }])}
        >
          Ölçüt ekle
        </button>
      )}
      <p>Toplam ağırlık %{criteria.reduce((n, c) => n + c.weight, 0)} / 100</p>
      <label>
        Onay için asgari puan
        <input type="number" name="approveAt" min="1" max="100" required defaultValue={80} />
      </label>
      <label>
        Koşullu onay için asgari puan
        <input type="number" name="conditionAt" min="0" max="99" required defaultValue={60} />
      </label>
      <button className="secondary-button" disabled={busy || criteria.reduce((n, c) => n + c.weight, 0) !== 100}>
        Ölçüt sürümünü yayımla
      </button>
    </form>
  );
}
function SupplierForm({ api, spaceId, open }: { api: ApiClient; spaceId: string; open: (id: string) => void }) {
  const [id] = useState(() => crypto.randomUUID()),
    [name, setName] = useState(""),
    [erp, setErp] = useState<CompanySnapshot | null>(null);
  const { run, busy, error } = useQualityChange(() => {});
  return (
    <form
      className="dms-form-grid"
      onSubmit={(e) => {
        const f = formData(e);
        void run(
          () =>
            postJson(api, root, {
              id,
              spaceId,
              name,
              code: f.get("code"),
              erpCompany: erp ? { id: erp.id, source: erp.source } : null,
            }),
          () => open(id),
        );
      }}
    >
      <h3>Tedarikçi kaydı</h3>
      {error && <p role="alert">{error}</p>}
      <label>
        Tedarikçi adı
        <input
          value={name}
          required
          maxLength={250}
          onChange={(e) => {
            setName(e.target.value);
            setErp(null);
          }}
        />
      </label>
      <label>
        Tedarikçi kodu
        <input name="code" required maxLength={80} />
      </label>
      <ErpCompanyPicker
        api={api}
        snapshot={erp}
        identityOnly
        onSelect={(c) => {
          setErp(c);
          if (c) setName(c.name);
        }}
      />
      <button className="primary-button" disabled={busy}>
        Tedarikçiyi kaydet
      </button>
    </form>
  );
}
export function SupplierRegister({
  api,
  spaces,
  selected,
  select,
  open,
}: {
  api: ApiClient;
  spaces: SpaceOption[];
  selected: string;
  select: (s: string) => void;
  open: (id: string) => void;
}) {
  const space = spaces.find((s) => s.id === selected) ?? spaces[0];
  const [asOf, setAsOf] = useState(complaintToday),
    [mode, setMode] = useState<"" | "new" | "rubric">("");
  const list = useQualityData<Register>(api, space && asOf ? root + "?spaceId=" + space.id + "&asOf=" + asOf : "");
  if (!space) return null;
  return (
    <section className="management-card dms-panel quality-panel">
      <h2>Tedarikçi kalitesi</h2>
      <div className="dms-inline-actions">
        <label>
          Tedarikçi alanı{" "}
          <select
            className="dms-select"
            value={space.id}
            onChange={(e) => {
              select(e.target.value);
              setMode("");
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
          Onaylı liste tarihi
          <input type="date" value={asOf} required onChange={(e) => setAsOf(e.target.value)} />
        </label>
      </div>
      {list.error && <p role="alert">{list.error}</p>}
      {list.data && (
        <>
          <h3>Seçili tarihte onaylı tedarikçiler</h3>
          {!list.data.approved.length && <p>Bu tarihte onaylı tedarikçi yok.</p>}
          {list.data.approved.map((s) => (
            <div key={s.id}>
              <button className="text-button" onClick={() => open(s.id)}>
                {s.name} · {s.code}
              </button>{" "}
              · {scoreText(s.hundredths)} puan
            </div>
          ))}
          <h3>Tedarikçi kayıtları</h3>
          {list.data.suppliers.map((s) => (
            <button className="text-button" key={s.id} onClick={() => open(s.id)}>
              {s.code} · {s.name}
            </button>
          ))}
          <div className="dms-inline-actions">
            {list.data.canWrite && (
              <button className="secondary-button" onClick={() => setMode(mode === "new" ? "" : "new")}>
                Tedarikçi ekle
              </button>
            )}
            {list.data.canManageRules && (
              <button className="secondary-button" onClick={() => setMode(mode === "rubric" ? "" : "rubric")}>
                Ölçüt sürümü ekle
              </button>
            )}
          </div>
          {!!list.data.rubrics.length && (
            <details>
              <summary>Yayımlanmış değerlendirme ölçütleri</summary>
              {list.data.rubrics.map((v) => (
                <p key={v.id}>
                  Sürüm {v.version} · {formatCalendarDate(v.validFrom)} ·{" "}
                  {v.criteria.map((c) => c.label + " %" + c.weight).join(", ")} · Onay ≥ {v.approveAt} · Koşullu ≥{" "}
                  {v.conditionAt}
                </p>
              ))}
            </details>
          )}
          {mode === "new" && <SupplierForm api={api} spaceId={space.id} open={open} />}
          {mode === "rubric" && (
            <RubricForm
              api={api}
              spaceId={space.id}
              done={() => {
                setMode("");
                list.refresh();
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

function AssessmentForm({
  api,
  supplier,
  rubrics,
  done,
}: {
  api: ApiClient;
  supplier: Supplier;
  rubrics: Rubric[];
  done: () => void;
}) {
  const [id] = useState(() => crypto.randomUUID()),
    [end, setEnd] = useState(complaintToday),
    [scores, setScores] = useState<string[]>([]);
  const rubric = rubrics.find((r) => r.validFrom.slice(0, 10) <= end);
  const cases = useQualityData<Source[]>(api, "/api/quality/cases?spaceId=" + supplier.spaceId);
  const { run, busy, error } = useQualityChange(() => {});
  const complete = rubric?.criteria.every((_, i) => scores[i] !== undefined && scores[i] !== "");
  const result =
    complete && rubric
      ? scoreSupplier(rubric.criteria, scores.map(Number), rubric.approveAt, rubric.conditionAt)
      : null;
  return (
    <form
      className="dms-form-grid"
      onSubmit={(e) => {
        const f = formData(e);
        if (!rubric) return;
        void run(
          () =>
            postJson(api, root + "/" + supplier.id + "/assessments", {
              id,
              rubricId: rubric.id,
              periodStart: f.get("start"),
              periodEnd: end,
              decidedOn: f.get("decidedOn"),
              scores: rubric.criteria.map((_, i) => Number(scores[i])),
              note: f.get("note"),
              caseIds: f.getAll("caseIds"),
            }),
          done,
        );
      }}
    >
      <h3>Dönem değerlendirmesi</h3>
      {(error || cases.error) && <p role="alert">{error || cases.error}</p>}
      <label>
        Dönem başlangıcı
        <input type="date" name="start" required max={end} />
      </label>
      <label>
        Dönem sonu
        <input
          type="date"
          required
          value={end}
          max={complaintToday()}
          onChange={(e) => {
            setEnd(e.target.value);
            setScores([]);
          }}
        />
      </label>
      <label>
        Karar tarihi
        <input type="date" name="decidedOn" required min={end} max={complaintToday()} defaultValue={complaintToday()} />
      </label>
      {rubric ? (
        <>
          <p>
            Ölçüt sürümü {rubric.version} · Onay ≥ {rubric.approveAt} · Koşullu ≥ {rubric.conditionAt}
          </p>
          {rubric.criteria.map((r, i) => (
            <label key={rubric.id + i}>
              {r.label} · %{r.weight}
              <input
                type="number"
                min="0"
                max="100"
                required
                value={scores[i] ?? ""}
                onChange={(e) =>
                  setScores((old) => {
                    const next = [...old];
                    next[i] = e.target.value;
                    return next;
                  })
                }
              />
            </label>
          ))}
        </>
      ) : (
        <p>Bu dönem için geçerli ölçüt sürümü bulunamadı.</p>
      )}
      <label>
        Dayanak DÖF kayıtları
        <select multiple name="caseIds">
          {cases.data?.map((c) => (
            <option key={c.id} value={c.id}>
              DÖF-{c.number} · {c.title}
            </option>
          ))}
        </select>
      </label>
      <label>
        Değerlendirme gerekçesi
        <textarea name="note" maxLength={2000} required />
      </label>
      {result && (
        <p>
          {scoreText(result.hundredths)} puan · {supplierDecisions[result.decision]}
        </p>
      )}
      <button className="primary-button" disabled={busy || !complete}>
        Dönem değerlendirmesini kaydet
      </button>
    </form>
  );
}
export function SupplierDetail({
  api,
  id,
  back,
  openCase,
}: {
  api: ApiClient;
  id: string;
  back: (s?: string) => void;
  openCase: (s: string) => void;
}) {
  const detail = useQualityData<Supplier & { rubrics: Rubric[]; history: History[] }>(api, root + "/" + id),
    s = detail.data;
  const rights = useQualityData<{ canCreate: boolean }>(api, s ? "/api/quality/options?spaceId=" + s.spaceId : "");
  const [entry, setEntry] = useState(false);
  return (
    <section className="management-card dms-panel quality-panel">
      <button className="text-button" onClick={() => back(s?.spaceId)}>
        Tedarikçi listesine dön
      </button>
      {(detail.error || rights.error) && <p role="alert">{detail.error || rights.error}</p>}
      {s && (
        <>
          <h2>
            {s.code} · {s.name}
          </h2>
          {s.erpCompanyId && <p>ERP firma kaydı · {s.erpCompanyId}</p>}
          {rights.data?.canCreate && (
            <button className="secondary-button" onClick={() => setEntry(!entry)}>
              {entry ? "Vazgeç" : "Dönem puanı gir"}
            </button>
          )}
          {entry && (
            <AssessmentForm
              api={api}
              supplier={s}
              rubrics={s.rubrics}
              done={() => {
                detail.refresh();
                setEntry(false);
              }}
            />
          )}
          <h3>Değerlendirme geçmişi</h3>
          {!s.history.length && <p>Bu tedarikçi için kayıtlı dönem yok.</p>}
          {s.history.map((r) => (
            <article className="dms-version-card" key={r.id}>
              <strong>
                {formatCalendarDate(r.periodStart)} – {formatCalendarDate(r.periodEnd)} · {scoreText(r.hundredths)} puan
                · {supplierDecisions[r.decision]}
              </strong>
              <p>
                Karar {formatCalendarDate(r.decidedOn)} · Ölçüt sürümü {r.rubric.version} · Onay ≥ {r.rubric.approveAt}{" "}
                · Koşullu ≥ {r.rubric.conditionAt}
              </p>
              {r.rubric.criteria.map((c, i) => (
                <div key={c.label}>
                  {c.label} · {r.scores[i]} × %{c.weight} = {scoreText(r.scores[i] * c.weight)} puan
                </div>
              ))}
              <p>{r.note}</p>
              {r.sources.map((c) => (
                <button className="text-button" key={c.id} onClick={() => openCase(c.id)}>
                  DÖF-{c.number} · {c.title}
                </button>
              ))}
            </article>
          ))}
        </>
      )}
    </section>
  );
}

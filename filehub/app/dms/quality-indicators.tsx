"use client";
import { useState } from "react";
import { formatCalendarDate, formatter, type ApiClient } from "../portal-ui";
import type { SpaceOption } from "./shared";
import { useQualityData } from "./quality-hooks";

type Indicators = {
  pending: number;
  averageDays: number | null;
  readings: { id: string; title: string; sequence: number; pending: number }[];
  actions: { id: string; caseId: string; number: number; description: string; dueAt: string }[];
  responses: { id: string; number: number; title: string; days: number }[];
};
export function QualityIndicators({
  api,
  spaces,
  openDocument,
  openCase,
  openComplaint,
  revision,
}: {
  api: ApiClient;
  revision: number;
  spaces: SpaceOption[];
  openDocument: (id: string) => void;
  openCase: (id: string) => void;
  openComplaint: (id: string) => void;
}) {
  const [selection, setSelection] = useState("");
  const space = spaces.find((s) => s.id === selection) ?? spaces[0];
  const { data, error } = useQualityData<Indicators>(
    api,
    space ? "/api/quality/indicators?spaceId=" + space.id : "",
    revision,
  );
  if (!space) return null;
  return (
    <section className="management-card dms-panel quality-panel">
      <h2>Kalite göstergeleri</h2>
      <label>
        Gösterge alanı{" "}
        <select className="dms-select" value={space.id} onChange={(e) => setSelection(e.target.value)}>
          {spaces.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      {data && (
        <div className="quality-panel">
          <details>
            <summary>Bekleyen okuma teyidi · {data.pending}</summary>
            {data.readings.map((r) => (
              <p key={r.id}>
                <button className="text-button" onClick={() => openDocument(r.id)}>
                  {r.title} · Sürüm {r.sequence}
                </button>{" "}
                · {r.pending} kişi
              </p>
            ))}
          </details>
          <details>
            <summary>Geciken DÖF aksiyonu · {data.actions.length}</summary>
            {data.actions.map((r) => (
              <p key={r.id}>
                <button className="text-button" onClick={() => openCase(r.caseId)}>
                  DÖF-{r.number} · {r.description}
                </button>{" "}
                · {formatCalendarDate(r.dueAt)}
              </p>
            ))}
          </details>
          <details>
            <summary>
              Ortalama ilk müşteri yanıtı ·{" "}
              {data.averageDays === null ? "Henüz yanıt yok" : formatter.format(data.averageDays) + " gün"} ·{" "}
              {data.responses.length} yanıtlı şikâyet
            </summary>
            {data.responses.map((r) => (
              <p key={r.id}>
                <button className="text-button" onClick={() => openComplaint(r.id)}>
                  Şikâyet-{r.number} · {r.title}
                </button>{" "}
                · {r.days} gün
              </p>
            ))}
          </details>
        </div>
      )}
    </section>
  );
}

"use client";

import { AlertTriangle, FileCheck2, LoaderCircle, RefreshCw, ShieldCheck, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { errorMessage, formatDate, type ApiClient } from "../portal-ui";
import { documentFileUrl, InlineNotice, postJson, type DocumentCore } from "./shared";

type Position = "favorable" | "adverse" | "neutral" | "uncertain";
type Risk = "critical" | "high" | "medium" | "low";
type Finding = {
  id: string;
  title: string;
  category: string;
  position: Position;
  risk: Risk;
  page: number;
  clause: string;
  quote: string;
  reasoning: string;
  suggestion: string;
  negotiation: string;
  verified: boolean;
};
type Report = { summary: string; warnings: string[]; missing_terms: string[]; findings: Finding[]; coverage: { pages: number; characters: number; empty_pages: number[]; low_confidence_pages: number[] } };
type Profile = { company: string; role: string; law: string; priorities: string };
type Review = { id: string; versionId: string; status: "RUNNING" | "COMPLETED" | "FAILED"; profile: Profile; model: string; result: Report | null; error: string; draftVersionId: string | null; createdAt: string; updatedAt: string; runningStale: boolean };
type ReviewList = { enabled: boolean; configured: boolean; userKeyAllowed: boolean; model: string; reviews: Array<Omit<Review, "runningStale">> };
type Selection = { id: string; replacement: string };

const positionLabels: Record<Position, string> = { favorable: "Şirket lehine", adverse: "Şirket aleyhine", neutral: "Nötr", uncertain: "Belirsiz" };
const riskLabels: Record<Risk, string> = { critical: "Kritik", high: "Yüksek", medium: "Orta", low: "Düşük" };
const STALE_RUNNING_MS = 5 * 60_000;

/** Sunucudan gelen incelemeyi, kesilmiş "sürüyor" durumu bilgisiyle işaretler (render dışında hesaplanır). */
function annotate(review: Omit<Review, "runningStale">): Review {
  return { ...review, runningStale: review.status === "RUNNING" && Date.now() - Date.parse(review.updatedAt) > STALE_RUNNING_MS };
}

export function ContractReviewPanel({ api, document, canWrite, ready, onRefresh, onOpenSource }: {
  api: ApiClient;
  document: DocumentCore;
  canWrite: boolean;
  ready: boolean;
  onRefresh: () => Promise<void>;
  onOpenSource: (page: number) => void;
}) {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [selected, setSelected] = useState("");
  const [configured, setConfigured] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [userKeyAllowed, setUserKeyAllowed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [profile, setProfile] = useState<Profile>({ company: "Buray Demiryolu İnşaat A.Ş.", role: "", law: "", priorities: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const review = reviews.find((item) => item.id === selected) ?? reviews[0];
  const report = review?.result ?? null;
  const stale = Boolean(review && review.versionId !== document.currentVersionId);
  const locked = ["REVIEW", "CONTROL_PENDING", "APPROVAL_PENDING", "ARCHIVED", "CANCELLED"].includes(document.status);

  const load = useCallback(async () => {
    const result = await api<ReviewList>(`/api/dms/documents/${document.id}/contract-reviews`);
    const annotated = result.reviews.map(annotate);
    setReviews(annotated);
    setConfigured(result.configured);
    setEnabled(result.enabled);
    setUserKeyAllowed(result.userKeyAllowed);
    if (!result.userKeyAllowed) setApiKey("");
    setModel(result.model);
    setLoaded(true);
    return annotated;
  }, [api, document.id]);

  useEffect(() => {
    let live = true;
    api<ReviewList>(`/api/dms/documents/${document.id}/contract-reviews`)
      .then((result) => {
        if (!live) return;
        setReviews(result.reviews.map(annotate));
        setConfigured(result.configured);
        setEnabled(result.enabled);
        setUserKeyAllowed(result.userKeyAllowed);
        if (!result.userKeyAllowed) setApiKey("");
        setModel(result.model);
        setLoaded(true);
      })
      .catch((loadError) => {
        if (live) setError(errorMessage(loadError));
      });
    return () => {
      live = false;
    };
  }, [api, document.id]);

  useEffect(() => {
    if (!reviews.some((item) => item.status === "RUNNING" && !item.runningStale)) return;
    const timer = window.setInterval(() => {
      void load().catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [reviews, load]);

  const field = (name: keyof Profile, value: string) => setProfile((current) => ({ ...current, [name]: value }));

  const start = async () => {
    if (!enabled || !loaded) return;
    setBusy(true);
    setError("");
    setNotice("Sözleşme inceleniyor. Sonucun gelmesi birkaç dakika sürebilir.");
    const key = apiKey;
    setApiKey("");
    try {
      const result = await postJson<Omit<Review, "runningStale">>(api, `/api/dms/documents/${document.id}/contract-reviews`, {
        requestId: crypto.randomUUID(),
        versionId: document.currentVersionId,
        profile,
        ...(userKeyAllowed && !configured && key ? { apiKey: key } : {}),
      });
      await load();
      setSelected(result.id);
      setNotice("İnceleme tamamlandı. Değişiklikleri tek tek kontrol ederek seçin.");
    } catch (startError) {
      setError(errorMessage(startError));
      setNotice("");
      await load().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  const draft = async (target: Review, selections: Selection[]) => {
    setBusy(true);
    setError("");
    try {
      await postJson(api, `/api/dms/documents/${document.id}/contract-draft`, { reviewId: target.id, revision: document.revision, confirmed: true, selections });
      await load();
      await onRefresh();
      setNotice("Seçtiğiniz değişiklikler Word taslağı olarak yeni sürüme kaydedildi. Orijinal ve onaylı sürüm korunuyor.");
    } catch (draftError) {
      setError(errorMessage(draftError));
    } finally {
      setBusy(false);
    }
  };

  return <div className="dms-contract">
    <div className="dms-contract-intro"><div><ShieldCheck size={22} /><h3>Sözleşme incelemesi</h3></div><p>Şirketin konumuna göre riskleri ve avantajları inceleyin. Seçtiğiniz önerilerden yeni bir Word taslağı oluşturun.</p><p className="dms-muted">Bu bir AI ön incelemesidir. Güncel mevzuat taraması veya hukuki uygunluk garantisi içermez; kritik hükümleri hukukçunuzla doğrulayın.</p></div>
    {error && <InlineNotice kind="error">{error}</InlineNotice>}
    {notice && <InlineNotice kind="info">{busy && <LoaderCircle className="spin" size={15} />} {notice}</InlineNotice>}

    {loaded && !enabled && <InlineNotice kind="info">AI sözleşme incelemesi bu ortamda kapalıdır. Yeni inceleme başlatılamaz ve kullanıcı API anahtarı kabul edilmez. Kayıtlı incelemeleri görüntüleyebilirsiniz.</InlineNotice>}
    {canWrite && enabled ? <form className="dms-contract-form" onSubmit={(event) => { event.preventDefault(); void start(); }}>
      <fieldset disabled={busy} className="dms-fieldset">
        <div className="dms-form-grid">
          <label>Şirketimizin sözleşmedeki tam adı *<input className="dms-input" required maxLength={250} value={profile.company} onChange={(event) => field("company", event.target.value)} /></label>
          <label>Sözleşmedeki rolümüz *<input className="dms-input" required maxLength={250} placeholder="Örn. yüklenici / satıcı / alıcı" value={profile.role} onChange={(event) => field("role", event.target.value)} /></label>
          <label className="span-two">Uygulanacak hukuk / değerlendirme varsayımı *<input className="dms-input" required maxLength={250} placeholder="Örn. Türk hukuku; sözleşmede belirlenmemişse bunu yazın" value={profile.law} onChange={(event) => field("law", event.target.value)} /></label>
          <label className="span-two">Ticari öncelikler ve kabul edilemez koşullar<textarea className="dms-textarea" maxLength={4000} rows={3} placeholder="Örn. ödeme en geç 30 gün; sorumluluk üst sınırı; tek taraflı fesihte tazminat. Belirtilmeyen koşullar şirket politikası sayılmaz." value={profile.priorities} onChange={(event) => field("priorities", event.target.value)} /></label>
        </div>
        {loaded && userKeyAllowed && !configured && <div className="dms-contract-connection"><label>OpenAI API anahtarı<input className="dms-input" required type="password" autoComplete="off" spellCheck={false} maxLength={1024} value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="sk-…" /></label><p className="dms-muted">Anahtar yalnızca bu inceleme isteğinde kullanılır; veritabanına, denetim izine veya tarayıcı depolamasına kaydedilmez. Kalıcı bağlantı sunucu yapılandırmasından yapılır.</p></div>}
        <p className="dms-muted">İncelemeyi başlatınca sözleşmenin çıkarılan metni ve yukarıdaki bilgiler OpenAI’a gönderilir. API hesabınızda kullanım oluşur. {model && <>Model: {model}.</>} Tek inceleme sınırı 160.000 karakterdir; belge sessizce kısaltılmaz.</p>
        {!ready && <InlineNotice kind="info">İnceleme için önce belgenin metin çıkarımı / OCR işlemini tamamlayın.</InlineNotice>}
        <button type="submit" className="primary-button" disabled={busy || !ready || !loaded || document.status === "ARCHIVED"}>{busy ? <LoaderCircle className="spin" size={16} /> : <Sparkles size={16} />}Sözleşmeyi incele</button>
      </fieldset>
    </form> : !canWrite && <InlineNotice kind="info">Kayıtlı incelemeleri görüntüleyebilirsiniz. Yeni inceleme ve taslak oluşturmak için düzenleme yetkisi gerekir.</InlineNotice>}

    <div className="dms-contract-history"><h3>İnceleme geçmişi</h3><button type="button" className="secondary-button" disabled={busy} onClick={() => void load().catch((loadError) => setError(errorMessage(loadError)))}><RefreshCw size={14} />Yenile</button></div>
    {!reviews.length ? <p className="dms-muted">Henüz inceleme yok. Sonuçlar bu belgeye ve incelenen sürüme bağlı olarak saklanır.</p> : <label className="dms-inline-label">İnceleme seç<select className="dms-select" value={review?.id ?? ""} onChange={(event) => setSelected(event.target.value)}>{reviews.map((item) => <option key={item.id} value={item.id}>{formatDate(item.createdAt)} · {item.profile.company} · {item.status === "COMPLETED" ? "Tamamlandı" : item.status === "FAILED" ? "Başarısız" : "İşleniyor"} · {item.id.slice(0, 6)}</option>)}</select></label>}
    {review?.status === "FAILED" && <InlineNotice kind="error">{review.error}</InlineNotice>}
    {review?.status === "RUNNING" && <InlineNotice kind="info">{review.runningStale ? "Bu incelemeden sonuç alınamadı. Yeni inceleme başlatabilirsiniz." : "İnceleme sürüyor. Sonuçları yenileyebilirsiniz."}</InlineNotice>}

    {report && review && <ReviewFindings key={`${review.id}:${document.currentVersionId}`} review={review} report={report} stale={stale} locked={locked} canWrite={canWrite} busy={busy} documentId={document.id} onOpenSource={onOpenSource} onDraft={(selections) => void draft(review, selections)} />}
  </div>;
}

/** Bulgu filtresi, seçilen değişiklikler ve onay kutusu inceleme/sürüm çiftine bağlıdır; üst bileşen `key` ile sıfırlar. */
function ReviewFindings({ review, report, stale, locked, canWrite, busy, documentId, onOpenSource, onDraft }: {
  review: Review;
  report: Report;
  stale: boolean;
  locked: boolean;
  canWrite: boolean;
  busy: boolean;
  documentId: string;
  onOpenSource: (page: number) => void;
  onDraft: (selections: Selection[]) => void;
}) {
  const [filter, setFilter] = useState("all");
  const [changes, setChanges] = useState<Record<string, string>>({});
  const [accepted, setAccepted] = useState(false);
  const findings = report.findings.filter((finding) => filter === "all" || (filter === "unverified" ? !finding.verified : finding.position === filter));
  const selectedCount = Object.keys(changes).length;

  const toggle = (finding: Finding, value: boolean) => {
    setAccepted(false);
    setChanges((current) => {
      const next = { ...current };
      if (value) next[finding.id] = finding.suggestion;
      else delete next[finding.id];
      return next;
    });
  };

  return <>
    <div className="dms-contract-summary"><h3>İnceleme özeti</h3><p>{report.summary}</p><p className="dms-muted">{review.profile.company} · {review.profile.role} · {review.profile.law} · {review.model}</p>{review.profile.priorities && <p className="dms-muted">Öncelikler: {review.profile.priorities}</p>}<p className="dms-muted">Kapsam: {report.coverage.pages} sayfa / metin bölümü · {report.coverage.characters.toLocaleString("tr-TR")} karakter · {report.findings.length} bulgu</p></div>
    {stale && <InlineNotice kind="info">Bu rapor önceki sürüme aittir. Güncel sözleşmeye uygulamak için yeniden inceleme yapın.</InlineNotice>}
    {report.coverage.empty_pages.length > 0 && <InlineNotice kind="error">Metni okunamayan sayfalar: {report.coverage.empty_pages.join(", ")}. İnceleme bu sayfaların içeriğini kapsamıyor.</InlineNotice>}
    {report.coverage.low_confidence_pages.length > 0 && <InlineNotice kind="info">OCR güveni düşük sayfalar: {report.coverage.low_confidence_pages.join(", ")}. Alıntıları orijinalle karşılaştırın.</InlineNotice>}
    {(report.warnings.length > 0 || report.missing_terms.length > 0) && <div className="dms-contract-cautions"><h4><AlertTriangle size={17} />Belirsizlikler ve eksik hükümler</h4><ul>{report.warnings.map((warning, index) => <li key={`w${index}`}>{warning}</li>)}{report.missing_terms.map((term, index) => <li key={`m${index}`}>Eksik / ayrıca değerlendirin: {term}</li>)}</ul></div>}
    <label className="dms-inline-label">Bulguları filtrele<select className="dms-select" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">Tüm bulgular</option>{(Object.keys(positionLabels) as Position[]).map((position) => <option key={position} value={position}>{positionLabels[position]}</option>)}<option value="unverified">Alıntısı doğrulanamayanlar</option></select></label>
    {!findings.length && <p className="dms-muted">Bu görünümde bulgu yok. Bu durum sözleşmenin risksiz olduğu anlamına gelmez.</p>}
    {findings.map((finding) => <article key={finding.id} className={`dms-contract-finding risk-${finding.risk}`}>
      <div className="dms-finding-head"><h4>{finding.clause || "Madde"} · {finding.title}</h4><span className={`dms-contract-risk ${finding.risk}`}>{riskLabels[finding.risk]} risk</span></div>
      <div className="dms-finding-meta"><span className="status-badge">{positionLabels[finding.position]}</span><span className="dms-muted">{finding.category} · Sayfa / bölüm {finding.page}</span>{finding.verified ? <span className="dms-ok">Alıntı eşleşti</span> : <span className="dms-danger">Alıntı doğrulanamadı</span>}{!stale && finding.verified && <button type="button" className="table-action" onClick={() => onOpenSource(finding.page)}>Kaynağı aç</button>}</div>
      <div className="dms-contract-comparison"><div><h5>Mevcut hüküm</h5><blockquote>{finding.quote}</blockquote></div><div><h5>Değerlendirme</h5><p>{finding.reasoning}</p>{finding.negotiation && <p><strong>Müzakere notu: </strong>{finding.negotiation}</p>}</div></div>
      {finding.suggestion && <div className="dms-contract-proposal"><h5>Önerilen hüküm</h5>{Object.hasOwn(changes, finding.id) ? <textarea className="dms-textarea" aria-label={`Önerilen hüküm ${finding.id}`} value={changes[finding.id]} maxLength={12000} rows={5} disabled={busy} onChange={(event) => { setAccepted(false); setChanges((current) => ({ ...current, [finding.id]: event.target.value })); }} /> : <p>{finding.suggestion}</p>}{canWrite && <label className="dms-checkbox-row"><input type="checkbox" checked={Object.hasOwn(changes, finding.id)} onChange={(event) => toggle(finding, event.target.checked)} disabled={busy || !finding.verified || stale || Boolean(review.draftVersionId) || locked} />Bu değişikliği taslağa dahil et</label>}</div>}
    </article>)}
    {review.draftVersionId ? <InlineNotice kind="info">Bu incelemeden taslak oluşturuldu. <a className="dms-link" href={documentFileUrl(documentId, review.draftVersionId)}>Word taslağını indir</a></InlineNotice> : canWrite && <div className="dms-contract-finalize"><h4><FileCheck2 size={20} />{selectedCount} değişiklik seçildi</h4><p>Yeni Word taslağı çıkarılan metinden oluşturulur. Orijinal biçim, tablolar, görseller ve imzalar korunmaz. Seçilmemiş metin korunur; boş okunan sayfalar eklenemez. Word sayfa düzeni kaynak PDF ile aynı olmayabilir.</p><label className="dms-checkbox-row"><input type="checkbox" checked={accepted} disabled={busy || stale || !selectedCount} onChange={(event) => setAccepted(event.target.checked)} />Seçili değişiklikleri ve metin çıkarımı kapsamını kontrol ettim; yeni taslak olarak kaydedilmesini onaylıyorum.</label><button type="button" className="primary-button" disabled={busy || !accepted || stale || !selectedCount || locked} onClick={() => onDraft(Object.entries(changes).map(([id, replacement]) => ({ id, replacement })))}>Seçili değişikliklerden Word taslağı oluştur</button></div>}
  </>;
}

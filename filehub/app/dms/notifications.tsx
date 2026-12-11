"use client";

import { Bell, Check, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { errorMessage, formatDateTime, useModalFocus, type ApiClient } from "../portal-ui";
import { DocumentDetailModal } from "./document-detail";
import { useDocumentProcessor, type Notify } from "./documents-view";
import type { DmsSettings } from "./shared";

type Receipt = { id: string; documentId: string; kind: string; title: string; number: string; message: string; readAt: string | null; createdAt: string };
type NotificationPage = { notifications: Receipt[]; total: number; unreadCount: number; qualityCount?: number; nextCursor: string | null };
type Preferences = { workflowEnabled: boolean; processingEnabled: boolean; remindersEnabled: boolean };

/** Mounted with a user-id key: receipt state is never shared between signed-in users. */
export function NotificationBell({ api, settings, notify, onQuality }: { onQuality?: () => void; api: ApiClient; settings: DmsSettings | null; notify: Notify }) {
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [qualityCount, setQualityCount] = useState(0);
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [initialTab, setInitialTab] = useState<"preview" | "distribution">("preview");
  const { processFile } = useDocumentProcessor(api, notify, settings);
  const refreshBadge = useCallback(async () => {
    const page = await api<NotificationPage>("/api/notifications");
    setUnreadCount(page.unreadCount);
    setQualityCount(page.qualityCount ?? 0);
  }, [api]);
  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    const poll = () => {
      if (document.visibilityState === "hidden") return;
      void api<NotificationPage>("/api/notifications", { signal: controller.signal }).then((page) => {
        if (live) { setUnreadCount(page.unreadCount); setQualityCount(page.qualityCount ?? 0); }
      }).catch(() => { if (live) setUnreadCount(0); });
    };
    poll();
    const timer = window.setInterval(poll, 30_000);
    window.addEventListener("focus", poll);
    return () => { live = false; controller.abort(); window.clearInterval(timer); window.removeEventListener("focus", poll); };
  }, [api]);
  return <>
    <button className="icon-button notification" aria-label="Bildirimler" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <Bell size={19} />{(unreadCount > 0 || qualityCount > 0) && <i aria-hidden="true" />}<span className="sr-only">{unreadCount} okunmamış bildirim · {qualityCount} geciken kalite görevi</span>
    </button>
    {/* The sticky header's backdrop-filter creates a containing block for fixed children.
        Dialogs belong to the document viewport, not the 64px header. */}
    {open && createPortal(<NotificationModal api={api} onQuality={onQuality} onClose={() => setOpen(false)} onCount={setUnreadCount} onOpenDocument={(receipt) => { setOpen(false); setInitialTab(receipt.kind === "READ_REQUESTED" ? "distribution" : "preview"); setDocumentId(receipt.documentId); }} />, document.querySelector(".filehub-ui") ?? document.body)}
    {documentId && createPortal(<DocumentDetailModal key={documentId} api={api} id={documentId} initialTab={initialTab} settings={settings} onClose={() => setDocumentId(null)} onChanged={refreshBadge} onOpenDocument={id => { setInitialTab("preview"); setDocumentId(id); }} notify={notify} processFile={processFile} />, document.querySelector(".filehub-ui") ?? document.body)}
  </>;
}

function NotificationModal({ api, onClose, onCount, onOpenDocument, onQuality }: {
  onQuality?: () => void;
  api: ApiClient; onClose: () => void; onCount: (count: number) => void; onOpenDocument: (receipt: Receipt) => void;
}) {
  const dialogRef = useModalFocus<HTMLElement>(onClose);
  const [page, setPage] = useState<NotificationPage | null>(null);
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [unread, setUnread] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState("");
  const requestSequence = useRef(0);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const load = useCallback(async (after?: string) => {
    const sequence = ++requestSequence.current;
    setBusy(true); setMessage("");
    try {
      const query = new URLSearchParams({ unread: unread ? "1" : "0" });
      if (after) query.set("after", after);
      const next = await api<NotificationPage>(`/api/notifications?${query}`);
      if (!mounted.current || sequence !== requestSequence.current) return;
      setPage((previous) => after && previous ? { ...next, notifications: [...previous.notifications, ...next.notifications].filter((row, i, rows) => rows.findIndex((item) => item.id === row.id) === i) } : next);
      onCount(next.unreadCount);
    } catch (error) {
      if (mounted.current && sequence === requestSequence.current) { setPage(null); setMessage(errorMessage(error, "Bildirimler yüklenemedi.")); }
    } finally { if (mounted.current && sequence === requestSequence.current) setBusy(false); }
  }, [api, unread, onCount]);
  useEffect(() => {
    mounted.current = true;
    const sequence = ++requestSequence.current;
    let ignore = false;
    void Promise.all([api<NotificationPage>(`/api/notifications?unread=${unread ? "1" : "0"}`), api<Preferences>("/api/notifications/preferences")]).then(([next, data]) => {
      if (ignore || sequence !== requestSequence.current) return;
      setPage(next); setPreferences(data); onCount(next.unreadCount);
    }).catch((error) => { if (!ignore && sequence === requestSequence.current) { setPage(null); setMessage(errorMessage(error, "Bildirimler yüklenemedi.")); } })
      .finally(() => { if (!ignore && sequence === requestSequence.current) setBusy(false); });
    return () => { ignore = true; };
  }, [api, unread, onCount]);
  const read = async (receipt: Receipt, openDocument: boolean) => {
    setBusy(true); setMessage("");
    try {
      await api(`/api/notifications/${receipt.id}/read`, { method: "POST" });
      await load();
      if (mounted.current && openDocument) onOpenDocument(receipt);
    } catch (error) {
      if (mounted.current) { await load(); if (mounted.current) setMessage(errorMessage(error, "Bildirim güncellenemedi.")); }
    } finally { if (mounted.current) setBusy(false); }
  };
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section ref={dialogRef} tabIndex={-1} className="modal notification-modal" role="dialog" aria-modal="true" aria-label="Bildirim merkezi">
      <div className="modal-head"><div><span className="eyebrow">BELGE MERKEZİ</span><h2>Bildirimler</h2><p>Yalnız erişebildiğiniz belgelerin görev ve durum bildirimleri.</p></div><button className="icon-button" onClick={onClose} aria-label="Pencereyi kapat"><X size={19} /></button></div>
      <div className="modal-body">
        <div className="notification-toolbar"><label><input type="checkbox" checked={unread} disabled={busy} onChange={(event) => { setBusy(true); setPage(null); setMessage(""); setUnread(event.target.checked); }} /> Yalnız okunmamış</label><button className="secondary-button" disabled={busy} onClick={() => void load()}><RefreshCw size={16} />Yenile</button></div>
        {message && <p role="alert">{message}</p>}{success && <p role="status">{success}</p>}
        {busy && <p role="status">Bildirimler güncelleniyor…</p>}
        {page && <p>{page.total} belge bildirimi · {page.unreadCount} okunmamış</p>}
        {!!page?.qualityCount && <p><a href={onQuality ? "/filehub/kalite" : "#kalite-merkezi"} onClick={event => { onClose(); if (onQuality) { event.preventDefault(); onQuality(); } }}>Kalite Merkezi · {page.qualityCount} gecikme bildirimi</a></p>}
        <ul className="notification-list" aria-label="Belge bildirimleri">{page?.notifications.map((receipt) => <li key={receipt.id} className="dms-version-card">
          <strong>{receipt.message}{!receipt.readAt && " · Yeni"}</strong><span>{receipt.number} · {receipt.title}</span><small>{formatDateTime(receipt.createdAt)}</small>
          <div className="notification-toolbar"><button className="text-button" disabled={busy} onClick={() => void read(receipt, true)}>Belgeyi aç</button>{!receipt.readAt && <button className="text-button" disabled={busy} onClick={() => void read(receipt, false)}><Check size={16} />Okundu işaretle</button>}</div>
        </li>)}</ul>
        {page && page.notifications.length === 0 && <p>Görünür bildirim yok.</p>}
        {page?.nextCursor && <button className="secondary-button" disabled={busy} onClick={() => void load(page.nextCursor!)}>Daha fazla bildirim</button>}
        {preferences && <form onSubmit={(event) => {
          event.preventDefault(); setBusy(true); setMessage(""); setSuccess("");
          void api<Preferences>("/api/notifications/preferences", { method: "PATCH", body: JSON.stringify(preferences) }).then(() => { if (mounted.current) setSuccess("Bildirim tercihleri kaydedildi."); }).catch((error) => { if (mounted.current) setMessage(errorMessage(error, "Tercihler kaydedilemedi.")); }).finally(() => { if (mounted.current) setBusy(false); });
        }}><fieldset disabled={busy}><legend>Bildirim tercihleri</legend>{([
          ["workflowEnabled", "İş akışı ve atamalar"], ["processingEnabled", "Belge işleme hataları"], ["remindersEnabled", "Süre hatırlatmaları"],
        ] as const).map(([key, label]) => <label key={key} className="notification-preference"><input type="checkbox" checked={preferences[key]} onChange={(event) => setPreferences({ ...preferences, [key]: event.target.checked })} /> {label}</label>)}<p>Tercihler yeni teslimatları etkiler; mevcut bildirimleri silmez. Süre hatırlatması bitiş tarihinden önceki 7 gün içinde bir kez üretilir.</p><button className="primary-button">Tercihleri kaydet</button></fieldset></form>}
      </div>
    </section>
  </div>;
}

"use client";
import { useEffect, useState } from "react";
import { errorMessage, type ApiClient } from "../portal-ui";

export const qualityStatusLabels = {
  OPEN: "Açık", IN_PROGRESS: "DÖF uygulanıyor", VERIFY: "Etkinlik kontrolünde", CLOSED: "Kapalı",
};

export function useQualityData<T>(api: ApiClient, path: string, revision = 0) {
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState<{ path: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult({ path, data });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ path, error: errorMessage(error, "Kayıtlar alınamadı.") });
    });
    return () => controller.abort();
  }, [api, path, tick, revision]);
  return { data: path && result?.path === path ? result.data : undefined,
    error: path && result?.path === path ? result.error : "", refresh: () => setTick(n => n + 1) };
}

export function useQualityChange(refresh: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(operation: () => Promise<unknown>, done?: () => void) {
    setBusy(true); setError("");
    try { await operation(); done?.(); }
    catch (cause) { setError(errorMessage(cause, "İşlem tamamlanamadı.")); }
    finally { refresh(); setBusy(false); }
  }
  return { busy, error, run };
}


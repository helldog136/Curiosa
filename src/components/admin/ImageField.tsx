"use client";

import { PLAIN_INPUT } from "./managerHints";
import { useState } from "react";
import { RATIOS, joinImageRef, splitImageRef, type Crop } from "@/core/imageCrop";
import { useAdvancedMode, useCropLabels } from "./CropLabels";
import { ImageCropper } from "./ImageCropper";
import { ui } from "./ui";
import { Spinner } from "./ActionKit";
import { useProgressText } from "./ProgressLabels";
import { StorageLine } from "./StorageLine";
import { HelpTip } from "./HelpTip";

const CROPPABLE = /^\/uploads\/[0-9a-f-]{36}\.(png|jpe?g|webp)$/;

/**
 * Champ image : URL libre ou envoi d'un fichier (stocké dans data/uploads).
 * Une image envoyée se recadre (bouton « Recadrer ») sans jamais être modifiée : la valeur du champ est l'original + son cadrage
 * (`/uploads/xxx.png?c=…`, voir core/imageCrop.ts) ; une valeur sans cadrage est l'image telle quelle, comme avant.
 */
export function ImageField({ name, label, defaultValue, uploadLabel, kind = "image", svg = false, onValue, required, help }: { help?: string; required?: boolean; name: string; label: string; defaultValue?: string | null; uploadLabel: string; kind?: "image" | "video" | "audio"; /** Accepte aussi le SVG (logos) : nettoyé par le serveur avant d'être enregistré. */ svg?: boolean; /** Appelé à chaque changement de valeur (saisie ou envoi), pour les éditeurs qui gardent l'état eux-mêmes. */ onValue?: (value: string) => void }) {
  const [value, setValue] = useState(defaultValue ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const c = useCropLabels();
  const advanced = useAdvancedMode();
  const p = useProgressText();
  const ref = splitImageRef(value);
  const ownFile = !advanced && kind === "image" && /^\/uploads\//.test(ref.path);
  const croppable = kind === "image" && CROPPABLE.test(ref.path);
  const change = (v: string) => { setValue(v); onValue?.(v); };
  const ratioName = (crop: Crop) => (crop.ratio === null ? c("original") : RATIOS.find((r) => Math.abs(r.value - crop.ratio!) < 0.002)?.id ?? c("free"));

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    const body = new FormData();
    body.set("file", file);
    if (svg) body.set("kind", "logo");
    if (kind === "audio") body.set("kind", "audio"); // le serveur refuse alors tout ce qui n'est pas un son (type lu dans le contenu)
    try {
      const res = await fetch("/api/admin/upload", { method: "POST", body });
      const json = (await res.json()) as { url?: string; detail?: string };
      if (res.ok && json.url) change(json.url);
      else setError(json.detail ?? p("uploadFailed"));
    } catch {
      setError(p("uploadFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="flex items-center gap-1"><label className={ui.label} htmlFor={name}>{label}</label><HelpTip help={help} name={label} always /></div>
      <div className="flex flex-wrap items-center gap-3">
        {/* La valeur envoyée (champ caché) = adresse + cadrage ; la personne ne voit et ne modifie que l'adresse. */}
        <input type="hidden" name={name} value={value} />
        {/* A file uploaded to the site: the person sees the picture, not its address (an address is only for advanced mode or for a link to another site). */}
        {ownFile && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={value} alt="" title={/\.(gif|svg)$/.test(ref.path) ? c("gif") : undefined} className="max-h-14 max-w-[8rem] rounded-lg border border-line" />
            <input {...PLAIN_INPUT} id={name} aria-label={label} readOnly tabIndex={-1} value="" className="sr-only" />
          </>
        )}
        {!ownFile && <input {...PLAIN_INPUT} id={name} required={required} value={ref.path} onChange={(e) => change(e.target.value)} placeholder={kind === "video" || kind === "audio" ? "/uploads/…" : c(advanced ? "urlPlaceholder" : "urlPlaceholderSimple")} className={`${ui.input} min-w-[12rem] flex-1`} />}
        <label className={`${ui.btn} min-h-11 ${busy ? "pointer-events-none cursor-progress" : "cursor-pointer"}`} aria-busy={busy || undefined}>
          {busy ? <><Spinner />{p("sending")}</> : uploadLabel}
          <input type="file" disabled={busy} accept={kind === "audio" ? "audio/mpeg,audio/ogg,audio/wav,audio/mp4,audio/aac,.mp3,.ogg,.wav,.m4a,.aac" : kind === "video" ? "video/mp4,video/webm" : `image/png,image/jpeg,image/webp,image/gif${svg ? ",image/svg+xml" : ""}`} className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        </label>
      </div>
      {ownFile && <button type="button" className="mt-1 text-sm text-muted underline-offset-2 hover:text-accent hover:underline" onClick={() => change("")}>{c("clear")}</button>}
      <StorageLine />
      {croppable && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" className={ui.btn} onClick={() => setEditing(true)}>✂ {c("button")}</button>
          {ref.crop && <span className={ui.chip}>{c("state", { ratio: ratioName(ref.crop) })}</span>}
          {ref.crop && <button type="button" className="text-sm text-muted underline-offset-2 hover:text-accent hover:underline" onClick={() => change(ref.path)}>{c("remove")}</button>}
        </div>
      )}
      {editing && croppable && (
        <ImageCropper src={ref.path} initial={ref.crop} warnSmall={!svg} onCancel={() => setEditing(false)} onApply={(crop) => { change(joinImageRef(ref.path, crop)); setEditing(false); }} />
      )}
      {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
      {value && kind === "video" && <video src={value} muted playsInline preload="metadata" className="mt-2 h-24 rounded-lg border border-line object-cover" />}
      {/* Écoute native du son choisi : le libellé du champ sert de texte alternatif ; rien n'est téléchargé avant d'appuyer sur lecture. */}
      {value && kind === "audio" && <audio src={value} controls preload="none" aria-label={label} className="mt-2 w-full max-w-sm" />}
      {value && kind === "image" && !ownFile && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={value} alt="" className="mt-2 max-h-32 max-w-full rounded-lg border border-line" />
      )}
    </div>
  );
}

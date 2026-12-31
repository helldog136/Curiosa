"use client";

import { useEffect } from "react";
import { APP_SCOPE, APP_SW_PATH } from "@/core/pwa";

/** Registers the service worker of the administration app (it keeps nothing, see core/pwa.ts). Nothing is drawn; without https or without support, nothing happens. */
export function AppWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register(APP_SW_PATH, { scope: APP_SCOPE }).catch(() => undefined);
  }, []);
  return null;
}

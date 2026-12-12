"use client";

import { useEffect } from "react";

/** 生产环境注册 Service Worker（开发环境下不注册，避免缓存干扰调试） */
export default function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {});
  }, []);
  return null;
}

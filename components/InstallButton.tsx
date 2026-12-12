"use client";

import { useEffect, useState } from "react";
import { IconInstall } from "./Icons";

type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

/**
 * 「添加到主屏幕」入口
 * - Android / Chrome：拦截 beforeinstallprompt，点击后弹出系统安装框
 * - iOS Safari：不支持安装事件，展示「分享 → 添加到主屏幕」指引
 * - 已安装（standalone）或桌面浏览器不支持时自动隐藏
 */
export default function InstallButton() {
  const [deferred, setDeferred] = useState<BIPEvent | null>(null);
  const [isIOS, setIsIOS] = useState(false);
  const [standalone, setStandalone] = useState(true);
  const [sheet, setSheet] = useState(false);

  useEffect(() => {
    const nav = navigator as Navigator & { standalone?: boolean };
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStandalone(window.matchMedia("(display-mode: standalone)").matches || nav.standalone === true);
    setIsIOS(/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BIPEvent);
    };
    const onInstalled = () => {
      setDeferred(null);
      setStandalone(true);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (standalone || (!deferred && !isIOS)) return null;

  const onClick = async () => {
    if (deferred) {
      await deferred.prompt();
      await deferred.userChoice.catch(() => null);
      setDeferred(null);
    } else {
      setSheet(true);
    }
  };

  return (
    <>
      <button id="install-btn" type="button" className="textbtn" onClick={onClick}>
        <IconInstall size={14} />
        添加到主屏幕
      </button>
      {sheet && (
        <div className="sheet-backdrop" role="presentation" onClick={() => setSheet(false)}>
          <div
            className="sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="ios-install-title">添加到主屏幕</h3>
            <ol>
              <li>在 Safari 中点击底部的「分享」按钮</li>
              <li>向下滑动，选择「添加到主屏幕」</li>
              <li>点击右上角「添加」，即可像 App 一样打开</li>
            </ol>
            <button type="button" className="cta__btn" onClick={() => setSheet(false)}>
              知道了
            </button>
          </div>
        </div>
      )}
    </>
  );
}

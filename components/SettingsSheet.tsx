"use client";

import { useState } from "react";
import { IconClose } from "./Icons";

export type UserAiSettings = {
  provider: "qwen" | "openai" | "gemini";
  apiKey: string;
  model: string;
};

export type ServerStatus = {
  hasServerAi: boolean;
  isMock: boolean;
  provider: string;
  model: string;
  hasAmap: boolean;
  hasAmapJs: boolean;
  allowUserKey: boolean;
  rateLimitPerHour: number;
};

const PROVIDERS: { id: UserAiSettings["provider"]; label: string; defaultModel: string; placeholder: string }[] = [
  { id: "qwen", label: "通义千问", defaultModel: "qwen3.6-plus", placeholder: "sk-..." },
  { id: "openai", label: "OpenAI", defaultModel: "gpt-5-mini", placeholder: "sk-..." },
  { id: "gemini", label: "Gemini", defaultModel: "gemini-3.5-flash-lite", placeholder: "AIza..." },
];

type Props = {
  open: boolean;
  status: ServerStatus | null;
  value: UserAiSettings;
  onSave: (next: UserAiSettings) => void;
  onClose: () => void;
};

function SettingsForm({
  status,
  initial,
  onSave,
  onClose,
}: {
  status: ServerStatus | null;
  initial: UserAiSettings;
  onSave: (next: UserAiSettings) => void;
  onClose: () => void;
}) {
  const [provider, setProvider] = useState<UserAiSettings["provider"]>(initial.provider);
  const [apiKey, setApiKey] = useState(initial.apiKey);
  const [model, setModel] = useState(initial.model);

  const activeProvider = PROVIDERS.find((p) => p.id === provider) ?? PROVIDERS[0];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({ provider, apiKey: apiKey.trim(), model: model.trim() });
    onClose();
  };

  return (
    <div
      className="sheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="sheet__head">
        <h3 id="settings-title">AI 模型与公开使用设置</h3>
        <button type="button" className="iconbtn" aria-label="关闭设置" onClick={onClose}>
          <IconClose size={16} />
        </button>
      </div>

      <div className="sheet__status">
        {status?.hasServerAi ? (
          <p>
            当前站点已配置<b>公用 AI 额度</b>（{status.provider} / {status.model}，每小时 {status.rateLimitPerHour}{" "}
            次），无需填写即可直接使用；填入个人 Key 可解除限流并切换模型。
          </p>
        ) : (
          <p>
            当前站点为<b>{status?.isMock ? "演示模式" : "待配置模式"}</b>。填入你自己的通义千问 / OpenAI / Gemini API
            Key，即可开启实时全平台联网选店。
          </p>
        )}
        <p className="sheet__note">
          安全说明：个人 API Key 仅保存在你的浏览器本地（localStorage），仅在发起选店请求时转发给对应模型服务商，服务器不会存储。
        </p>
      </div>

      {status && !status.allowUserKey ? (
        <p className="sheet__note" style={{ marginTop: 12 }}>
          站点管理员已关闭自定义 API Key 入口，当前统一使用站内公用额度。
        </p>
      ) : (
        <form className="sheet__form" onSubmit={handleSubmit}>
          <div>
            <span className="label" style={{ marginBottom: 8 }}>
              模型服务商
            </span>
            <div className="seg" role="radiogroup" aria-label="选择模型服务商">
              {PROVIDERS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  className="seg__item"
                  aria-checked={provider === p.id}
                  onClick={() => setProvider(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="user-api-key" className="label" style={{ marginBottom: 6 }}>
              个人 API Key（留空则使用站点默认配置）
            </label>
            <input
              id="user-api-key"
              type="password"
              className="input"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={activeProvider.placeholder}
              autoComplete="off"
            />
          </div>

          <div>
            <label htmlFor="user-model" className="label" style={{ marginBottom: 6 }}>
              自定义模型（可选，默认 {activeProvider.defaultModel}）
            </label>
            <input
              id="user-model"
              type="text"
              className="input"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={activeProvider.defaultModel}
              autoComplete="off"
            />
          </div>

          <div className="sheet__actions">
            {initial.apiKey && (
              <button
                type="button"
                className="textbtn"
                onClick={() => {
                  onSave({ provider: "qwen", apiKey: "", model: "" });
                  onClose();
                }}
              >
                清除个人 Key
              </button>
            )}
            <button id="save-settings-btn" type="submit" className="cta__btn" style={{ height: 46, fontSize: 15 }}>
              保存设置
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export default function SettingsSheet({ open, status, value, onSave, onClose }: Props) {
  if (!open) return null;
  return (
    <div className="sheet-backdrop" role="presentation" onClick={onClose}>
      <SettingsForm status={status} initial={value} onSave={onSave} onClose={onClose} />
    </div>
  );
}

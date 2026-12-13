"use client";

import { useState, useCallback } from "react";
import { supabase } from "../lib/supabase";

interface TikTokExportProps {
  user: { id: string; display_name: string; avatar_url: string; provider: string; email_is_synthetic: boolean } | null;
  loginWithTikTok: () => void;
  handleExport: (resolution: string, fps: number) => void;
  cancelExport: () => void;
  resolution: string;
  fps: number;
  exportState: { active: boolean; phase: string; progress: number; etaSec: number; error: string | null };
}

export const TikTokExport: React.FC<TikTokExportProps> = ({
  user,
  loginWithTikTok,
  handleExport,
  cancelExport,
  resolution,
  fps,
  exportState,
}) => {
  const [tiktokPublishState, setTiktokPublishState] = useState<{
    active: boolean;
    phase: string;
    progress: number;
    publishId?: string;
    error: string | null;
  }>({ active: false, phase: "", progress: 0, publishId: undefined, error: null });

  const handleTikTokPublish = useCallback(async (publishMode: "draft" | "direct") => {
    if (!user) {
      setTiktokPublishState({
        active: false,
        phase: "",
        progress: 0,
        publishId: undefined,
        error: "Faça login com TikTok primeiro.",
      });
      return;
    }
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      setTiktokPublishState({
        active: false,
        phase: "",
        progress: 0,
        publishId: undefined,
        error: "Sessão expirada. Faça login novamente.",
      });
      return;
    }

    setTiktokPublishState({ active: true, phase: "Iniciando publicação…", progress: 10, publishId: undefined, error: null });

    try {
      const videoTitle = `Àudeo X - ${new Date().toLocaleDateString("pt-BR")}`;

      const res = await fetch("https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-publish", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          user_id: user.id,
          video_url: "",
          publish_mode: publishMode,
          title: videoTitle,
        }),
      });

      const data = await res.json();
      if (data.error) {
        setTiktokPublishState({ active: false, phase: "", progress: 0, publishId: undefined, error: data.error });
        return;
      }

      setTiktokPublishState({
        active: false,
        phase: "Concluído",
        progress: 100,
        publishId: data.publish_id,
        error: null,
      });
    } catch (err: any) {
      setTiktokPublishState({ active: false, phase: "", progress: 0, publishId: undefined, error: err.message });
    }
  }, [user]);

  return (
    <div className="tiktok-export">
      <h3 style={{ margin: "20px 0 10px", font: "600 14px Karla,sans-serif", color: "#22304A" }}>
        Publicar no TikTok
      </h3>
      {user ? (
        <>
          <div style={{ marginBottom: 10 }}>
            <span style={{ font: "12px Karla,sans-serif", color: "#64748B" }}>
              Conectado como: {user.display_name}
            </span>
          </div>
          <div style={{ display: "grid", gap: 8 }}>
            <button
              type="button"
              disabled={tiktokPublishState.active}
              onClick={() => void handleTikTokPublish("draft")}
              className="btn morf-button btn--block"
              style={{ background: "#F2F5FA", color: "#22304A" }}
            >
              {tiktokPublishState.active ? "Enviando…" : "📥 Enviar como Rascunho (Inbox)"}
            </button>
            <button
              type="button"
              disabled={tiktokPublishState.active}
              onClick={() => void handleTikTokPublish("direct")}
              className="btn morf-button btn--block btn--hero"
            >
              {tiktokPublishState.active ? "Publicando…" : "🚀 Publicar Diretamente"}
            </button>
          </div>
          {tiktokPublishState.active && (
            <div className="export-progress" style={{ marginTop: 10 }}>
              <div className="export-progress-phase">{tiktokPublishState.phase}</div>
              <div className="transport-progress">
                <span>{tiktokPublishState.progress}%</span>
                <div>
                  <i style={{ width: `${tiktokPublishState.progress}%` }} />
                </div>
              </div>
            </div>
          )}
          {tiktokPublishState.publishId && (
            <p style={{ color: "#12805c", font: "600 12px Karla,sans-serif", marginTop: 10 }}>
              Publicado no TikTok! ID: {tiktokPublishState.publishId}
            </p>
          )}
          {tiktokPublishState.error && (
            <p className="export-error">{tiktokPublishState.error}</p>
          )}
        </>
      ) : (
        <button
          type="button"
          onClick={loginWithTikTok}
          className="btn morf-button btn--block btn--hero"
        >
          🎵 Entrar com TikTok para publicar
        </button>
      )}
    </div>
  );
};

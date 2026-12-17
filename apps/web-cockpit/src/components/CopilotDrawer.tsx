"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Bot,
  CheckCircle2,
  Hammer,
  Mic,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Video,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";

interface SpeechRecognitionResultAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike extends ArrayLike<SpeechRecognitionResultAlternativeLike> {
  isFinal?: boolean;
}

interface SpeechRecognitionResultEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;
import { apiFetch, API_BASE } from "../lib/api";
import { extrairMensagemErro, formatarMoedaBRL } from "../lib/sanitization";

interface CopilotCandidate {
  index: number;
  title: string;
  category: string;
  price: number;
  commission_rate: number;
  estimated_commission: number;
  in_vitrine: boolean;
  why: string;
  needs_affiliate_url?: boolean;
  needs_image?: boolean;
}

interface CopilotMissingInput {
  index: number;
  title: string;
  needs_affiliate_url: boolean;
  needs_image: boolean;
  price: number;
  commission_rate: number;
}

interface CopilotExecutedAction {
  type: string;
  product_id?: number;
  creative_id?: number;
  title?: string;
  summary?: string;
  count?: number;
}

interface CopilotMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  candidates_json?: CopilotCandidate[];
  missing_inputs_json?: CopilotMissingInput[];
  executed_actions_json?: CopilotExecutedAction[];
  created_at: string;
}

export interface CopilotPreferences {
  preferred_niches: string[];
  avoid_niches: string[];
  min_commission_pct: number;
  target_audience: string;
  preferred_voice_rate: string;
  require_extra_commission?: boolean;
  notes?: string;
}

interface CopilotThread {
  id: number;
  title: string;
  created_at: string;
  updated_at: string;
  message_count?: number;
}

interface CopilotStateResponse {
  threads?: CopilotThread[];
  active_thread_id?: number;
  messages: CopilotMessage[];
  preferences: CopilotPreferences;
  last_candidates: CopilotCandidate[];
}

interface CopilotChatResponse {
  reply: string;
  threads?: CopilotThread[];
  active_thread_id?: number;
  messages: CopilotMessage[];
  preferences: CopilotPreferences;
  candidates: CopilotCandidate[];
  missing_inputs: CopilotMissingInput[];
  executed_actions: CopilotExecutedAction[];
  refresh_needed: boolean;
}

interface CopilotDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  queuedPrompt: string | null;
  onConsumeQueuedPrompt: () => void;
  preferences: CopilotPreferences | null;
  onPreferencesChange: (prefs: CopilotPreferences) => void;
  onSystemUpdated: () => Promise<void> | void;
  onNavigateStudio: () => void;
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-extrabold text-slate-950 dark:text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 font-mono text-[11px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedChatContent({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  return (
    <div className="space-y-1.5">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={idx} className="h-1" />;
        }
        if (line.startsWith("### ") || line.startsWith("## ")) {
          const heading = line.replace(/^#{2,3}\s+/, "");
          return (
            <div
              key={idx}
              className="text-xs font-extrabold text-slate-950 dark:text-white pt-1"
            >
              {renderInlineMarkdown(heading)}
            </div>
          );
        }
        const bulletMatch = line.match(/^[-*•]\s+(.+)$/);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-commerce-orange shrink-0" />
              <span className="flex-1">{renderInlineMarkdown(bulletMatch[1])}</span>
            </div>
          );
        }
        const numMatch = line.match(/^(\d+[.)])\s+(.+)$/);
        if (numMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span className="font-extrabold text-commerce-orange shrink-0">
                {numMatch[1]}
              </span>
              <span className="flex-1">{renderInlineMarkdown(numMatch[2])}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

export function CopilotDrawer({
  open,
  onOpenChange,
  queuedPrompt,
  onConsumeQueuedPrompt,
  preferences,
  onPreferencesChange,
  onSystemUpdated,
  onNavigateStudio,
}: CopilotDrawerProps) {
  const [loading, setLoading] = useState(false);
  const [threads, setThreads] = useState<CopilotThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<number | null>(() => {
    try {
      const saved = window.localStorage.getItem("copilot_active_thread_id");
      return saved ? Number(saved) : null;
    } catch {
      return null;
    }
  });
  const [messages, setMessages] = useState<CopilotMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [inlineLinks, setInlineLinks] = useState<Record<number, string>>({});
  const [inlineImages, setInlineImages] = useState<Record<number, string>>({});
  const [errorMsg, setErrorMsg] = useState("");
  const [listening, setListening] = useState<boolean>(false);
  const [voiceBars, setVoiceBars] = useState<[number, number, number]>([5, 9, 5]);
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useState<boolean>(true);
  const [voicePersona, setVoicePersona] = useState<string>(() => {
    try {
      return window.localStorage.getItem("jarvis_voice_persona") || "Charon";
    } catch {
      return "Charon";
    }
  });
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const latestVoiceTextRef = useRef<string>("");
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrlRef = useRef<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const stopSpeech = () => {
    if (activeAudioRef.current) {
      try {
        activeAudioRef.current.pause();
        activeAudioRef.current.currentTime = 0;
      } catch {
        // ignore
      }
      activeAudioRef.current = null;
    }
    if (activeAudioUrlRef.current) {
      URL.revokeObjectURL(activeAudioUrlRef.current);
      activeAudioUrlRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  };

  const playVoiceSample = (persona: string) => {
    stopSpeech();
    try {
      const audio = new Audio(`/voices/${encodeURIComponent(persona)}.wav`);
      activeAudioRef.current = audio;
      audio.onplay = () => setIsSpeaking(true);
      audio.onended = () => setIsSpeaking(false);
      audio.onerror = () => setIsSpeaking(false);
      void audio.play().catch(() => setIsSpeaking(false));
    } catch {
      setIsSpeaking(false);
    }
  };

  const speakReply = async (rawText: string) => {
    if (!voiceReplyEnabled) return;
    const clean = rawText
      .replace(/https?:\/\/\S+/g, "")
      .replace(/[*_`#•📦⏰🎬📨⚙️🔥💸👉]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!clean) return;

    stopSpeech();
    try {
      const res = await fetch(`${API_BASE}/api/copilot/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: clean.slice(0, 750), voice: voicePersona }),
      });
      if (res.ok) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        activeAudioUrlRef.current = url;
        const audio = new Audio(url);
        activeAudioRef.current = audio;
        audio.onplay = () => setIsSpeaking(true);
        audio.onended = () => stopSpeech();
        audio.onerror = () => stopSpeech();
        await audio.play();
        return;
      }
    } catch {
      // Fallback para SpeechSynthesis do navegador
    }

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      const utter = new SpeechSynthesisUtterance(clean.slice(0, 700));
      utter.lang = "pt-BR";
      utter.rate = 1.05;
      const voices = window.speechSynthesis.getVoices();
      const ptVoice =
        voices.find((v) => v.lang.toLowerCase().includes("pt-br") && v.name.toLowerCase().includes("google")) ||
        voices.find((v) => v.lang.toLowerCase().includes("pt-br")) ||
        voices.find((v) => v.lang.toLowerCase().startsWith("pt"));
      if (ptVoice) utter.voice = ptVoice;
      utter.onstart = () => setIsSpeaking(true);
      utter.onend = () => setIsSpeaking(false);
      utter.onerror = () => setIsSpeaking(false);
      window.speechSynthesis.speak(utter);
    }
  };

  const stopAudioMeter = () => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach((t) => t.stop());
      audioStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setVoiceBars([5, 9, 5]);
  };

  const startAudioMeter = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        analyser.getByteFrequencyData(data);
        const low = data.slice(1, 5).reduce((a, b) => a + b, 0) / 4;
        const mid = data.slice(5, 11).reduce((a, b) => a + b, 0) / 6;
        const high = data.slice(11, 18).reduce((a, b) => a + b, 0) / 7;
        const mapHeight = (v: number) => Math.max(4, Math.min(18, Math.round(4 + (v / 180) * 14)));
        setVoiceBars([mapHeight(low), mapHeight(mid), mapHeight(high)]);
        rafRef.current = window.requestAnimationFrame(tick);
      };
      rafRef.current = window.requestAnimationFrame(tick);
    } catch {
      // Fallback silencioso caso getUserMedia não seja liberado
    }
  };

  const persistThreadChoice = (tid: number | null) => {
    setActiveThreadId(tid);
    try {
      if (tid) window.localStorage.setItem("copilot_active_thread_id", String(tid));
    } catch {
      // ignore
    }
  };

  const loadState = async (targetThreadId?: number | null) => {
    try {
      const tid = targetThreadId ?? activeThreadId;
      const qs = tid ? `?thread_id=${tid}` : "";
      const data = await apiFetch<CopilotStateResponse>(`/api/copilot/state${qs}`);
      setMessages(data.messages || []);
      if (data.threads) setThreads(data.threads);
      if (data.active_thread_id) persistThreadChoice(data.active_thread_id);
      if (data.preferences) {
        onPreferencesChange(data.preferences);
      }
    } catch {
      // Silencioso na inicialização
    }
  };

  const handleCreateThread = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ thread: CopilotThread; threads: CopilotThread[] }>(
        "/api/copilot/threads",
        {
          method: "POST",
          body: JSON.stringify({ title: "Nova conversa" }),
        }
      );
      setThreads(res.threads || []);
      if (res.thread?.id) {
        persistThreadChoice(res.thread.id);
        setMessages([]);
        setSelectedIds([]);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteThread = async (tid: number) => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        active_thread_id: number;
        threads: CopilotThread[];
      }>(`/api/copilot/threads/${tid}`, { method: "DELETE" });
      setThreads(res.threads || []);
      persistThreadChoice(res.active_thread_id);
      await loadState(res.active_thread_id);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && !queuedPrompt) {
      void loadState();
    }
  }, [open]);

  useEffect(() => {
    if (open && queuedPrompt && !loading) {
      const promptToRun = queuedPrompt;
      onConsumeQueuedPrompt();
      void sendChat({ message: promptToRun });
    }
  }, [open, queuedPrompt]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, open, loading]);

  const sendChat = async (payload: {
    message?: string;
    selected_indices?: number[];
    provided_inputs?: Array<{
      index: number;
      affiliate_url: string;
      image_url: string;
      allow_auto_link: boolean;
    }>;
  }) => {
    setLoading(true);
    setErrorMsg("");
    try {
      const msgLow = (payload.message || "").toLowerCase();
      const isJarvisCmd =
        Boolean(payload.message) &&
        !payload.selected_indices &&
        (msgLow.includes("jarvis") ||
          msgLow.includes("produtos de hoje") ||
          msgLow.includes("gere os vídeos") ||
          msgLow.includes("gerar vídeos") ||
          msgLow.includes("enfileir"));

      if (isJarvisCmd && payload.message) {
        const jRes = await apiFetch<{
          reply: string;
          messages: CopilotMessage[];
          refresh_needed: boolean;
        }>("/api/copilot/jarvis", {
          method: "POST",
          body: JSON.stringify({
            command: payload.message,
            thread_id: activeThreadId || 1,
          }),
        });
        setMessages(jRes.messages || []);
        if (jRes.reply) void speakReply(jRes.reply);
        if (jRes.refresh_needed) {
          await onSystemUpdated();
        }
        return;
      }

      const res = await apiFetch<CopilotChatResponse>(
        "/api/copilot/chat",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            thread_id: activeThreadId || undefined,
          }),
        },
        120000
      );
      setMessages(res.messages || []);
      if (res.reply) void speakReply(res.reply);
      if (res.threads) setThreads(res.threads);
      if (res.active_thread_id) persistThreadChoice(res.active_thread_id);
      if (res.preferences) {
        onPreferencesChange(res.preferences);
      }
      setSelectedIds([]);
      if (res.refresh_needed) {
        await onSystemUpdated();
      }
    } catch (err) {
      setErrorMsg(extrairMensagemErro(err));
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async () => {
    setLoading(true);
    try {
      const qs = activeThreadId ? `?thread_id=${activeThreadId}` : "";
      await apiFetch(`/api/copilot/reset${qs}`, { method: "POST" });
      setMessages([]);
      setSelectedIds([]);
      setInlineLinks({});
      setInlineImages({});
    } finally {
      setLoading(false);
    }
  };

  const toggleSelect = (idx: number) => {
    setSelectedIds((prev) =>
      prev.includes(idx) ? prev.filter((item) => item !== idx) : [...prev, idx]
    );
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => onOpenChange(true)}
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2.5 px-4 py-3 rounded-full bg-commerce-orange hover:bg-orange-600 text-white font-bold text-sm shadow-xl shadow-orange-500/30 transition active:scale-95"
        >
          <Sparkles className="w-4 h-4" />
          <span>Copiloto IA</span>
        </button>
      )}

      {open && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]">
          <div className="w-full max-w-md h-full bg-white dark:bg-slate-950 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col">
            {/* Cabeçalho */}
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-orange-500/15 text-commerce-orange flex items-center justify-center shrink-0">
                  <Bot className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                    Copiloto Inteligente
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Busca, ajusta regras e monta vídeos no sistema
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (isSpeaking) {
                      stopSpeech();
                      return;
                    }
                    if (voiceReplyEnabled) {
                      stopSpeech();
                      setVoiceReplyEnabled(false);
                    } else {
                      setVoiceReplyEnabled(true);
                    }
                  }}
                  title={
                    isSpeaking
                      ? "Parar de falar agora"
                      : voiceReplyEnabled
                      ? "Desativar resposta por voz"
                      : "Ativar resposta por voz"
                  }
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition ${
                    isSpeaking
                      ? "bg-red-500/15 text-red-500 border-red-500/30"
                      : voiceReplyEnabled
                      ? "bg-commerce-orange/15 text-commerce-orange border-commerce-orange/30"
                      : "bg-slate-100 dark:bg-slate-900 text-slate-500 border-slate-200 dark:border-slate-800"
                  }`}
                >
                  {voiceReplyEnabled ? (
                    <Volume2 className="w-3.5 h-3.5" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isSpeaking
                      ? "Parar voz"
                      : voiceReplyEnabled
                      ? "Desativar voz"
                      : "Ativar voz"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleReset()}
                  title="Limpar conversa"
                  className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-900"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  title="Fechar"
                  className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-900"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Seletor de Contextos / Conversas Salvas */}
            <div className="px-4 py-2 bg-slate-100/70 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
              <select
                aria-label="Conversas salvas"
                value={activeThreadId || ""}
                disabled={loading}
                onChange={(e) => {
                  const nextId = Number(e.target.value);
                  persistThreadChoice(nextId);
                  void loadState(nextId);
                }}
                className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 truncate"
              >
                {threads.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.message_count ?? 0} msgs)
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleCreateThread()}
                title="Iniciar nova conversa mantendo as anteriores salvas"
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold hover:opacity-90 disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Nova
              </button>
              {threads.length > 1 && activeThreadId && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleDeleteThread(activeThreadId)}
                  title="Excluir conversa atual"
                  className="shrink-0 p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              <select
                aria-label="Voz do Jarvis"
                value={voicePersona}
                onChange={(e) => {
                  const nextVoice = e.target.value;
                  setVoicePersona(nextVoice);
                  try {
                    window.localStorage.setItem("jarvis_voice_persona", nextVoice);
                  } catch {
                    // ignore
                  }
                  playVoiceSample(nextVoice);
                }}
                title="Escolher voz do Jarvis (reproduz amostra ao selecionar)"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-100"
              >
                {["Charon", "Aoede", "Fenrir", "Kore", "Leda", "Orus", "Puck", "Zephyr"].map((v) => (
                  <option key={v} value={v}>
                    Voz: {v}
                  </option>
                ))}
              </select>
            </div>

            {/* Memória ativa */}
            {preferences && (
              <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-1.5">
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300">
                  Público: {preferences.target_audience}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                  Comissão ≥ {preferences.min_commission_pct}%
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300">
                  Voz {preferences.preferred_voice_rate}
                </span>
                {preferences.preferred_niches.slice(0, 2).map((niche) => (
                  <span
                    key={niche}
                    className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                  >
                    {niche}
                  </span>
                ))}
              </div>
            )}

            {/* Histórico de mensagens */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {messages.length === 0 && (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-4 space-y-2">
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    Como posso atuar no seu sistema hoje?
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Posso buscar 5 produtos ideais para o seu público 35–55+, salvar novas regras de nicho/comissão e montar o produto + vídeo automaticamente.
                  </p>
                </div>
              )}

              {messages.map((msg) => {
                const isUser = msg.role === "user";
                const cands = Array.isArray(msg.candidates_json)
                  ? msg.candidates_json
                  : [];
                const missing = Array.isArray(msg.missing_inputs_json)
                  ? msg.missing_inputs_json
                  : [];
                const actions = Array.isArray(msg.executed_actions_json)
                  ? msg.executed_actions_json
                  : [];
                const builtActions = actions.filter(
                  (a) => a.type === "product_and_video_built"
                );

                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col gap-2 ${
                      isUser ? "items-end" : "items-start"
                    }`}
                  >
                    <div
                      className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                        isUser
                          ? "bg-commerce-orange text-white rounded-br-sm"
                          : "bg-slate-100 dark:bg-slate-900 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-800 rounded-bl-sm"
                      }`}
                    >
                      {isUser ? (
                        msg.content
                      ) : (
                        <FormattedChatContent content={msg.content} />
                      )}
                    </div>

                    {/* Candidatos sugeridos */}
                    {!isUser && cands.length > 0 && (
                      <div className="w-full space-y-2">
                        {cands.map((cand) => {
                          const checked = selectedIds.includes(cand.index);
                          return (
                            <div
                              key={cand.index}
                              className={`rounded-xl border p-2.5 transition ${
                                checked
                                  ? "border-commerce-orange bg-orange-50/60 dark:bg-orange-950/20"
                                  : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => toggleSelect(cand.index)}
                                  className="text-left flex-1 min-w-0"
                                >
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-[11px] font-extrabold text-commerce-orange">
                                      #{cand.index}
                                    </span>
                                    <span className="text-xs font-bold text-slate-900 dark:text-white line-clamp-1">
                                      {cand.title}
                                    </span>
                                  </div>
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                                    <span className="font-mono font-bold text-slate-700 dark:text-slate-300">
                                      {formatarMoedaBRL(cand.price)}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 font-bold">
                                      {cand.commission_rate}% (~{formatarMoedaBRL(cand.estimated_commission)})
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold">
                                      {cand.in_vitrine ? "Vitrine 80%" : "Feed 20%"}
                                    </span>
                                  </div>
                                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                                    {cand.why}
                                  </p>
                                </button>
                                <div className="shrink-0 flex flex-col gap-1">
                                  <button
                                    type="button"
                                    disabled={loading}
                                    onClick={() =>
                                      void sendChat({ selected_indices: [cand.index] })
                                    }
                                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold hover:opacity-90 disabled:opacity-50"
                                  >
                                    <Hammer className="w-3 h-3" />
                                    Montar
                                  </button>
                                  <button
                                    type="button"
                                    disabled={loading}
                                    onClick={() =>
                                      void sendChat({
                                        message: `Já postei ${cand.title}`,
                                      })
                                    }
                                    className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[10px] font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white disabled:opacity-50"
                                  >
                                    Já postei
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}

                        {selectedIds.length > 0 && (
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() =>
                              void sendChat({ selected_indices: selectedIds })
                            }
                            className="w-full py-2 rounded-xl bg-commerce-orange text-white text-xs font-bold hover:bg-orange-600 transition disabled:opacity-50"
                          >
                            Montar {selectedIds.length} selecionado(s)
                          </button>
                        )}
                      </div>
                    )}

                    {/* Solicitação inline de insumos faltantes */}
                    {!isUser && missing.length > 0 && (
                      <div className="w-full space-y-2.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/20 p-3">
                        {missing.map((item) => (
                          <div key={item.index} className="space-y-1.5">
                            <p className="text-[11px] font-bold text-slate-900 dark:text-white">
                              #{item.index} {item.title}
                            </p>
                            <input
                              type="url"
                              placeholder="Cole seu link de afiliado da Shopee aqui..."
                              value={inlineLinks[item.index] || ""}
                              onChange={(e) =>
                                setInlineLinks((prev) => ({
                                  ...prev,
                                  [item.index]: e.target.value,
                                }))
                              }
                              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                            />
                            <input
                              type="url"
                              placeholder="URL da imagem do produto (opcional)"
                              value={inlineImages[item.index] || ""}
                              onChange={(e) =>
                                setInlineImages((prev) => ({
                                  ...prev,
                                  [item.index]: e.target.value,
                                }))
                              }
                              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                            />
                          </div>
                        ))}
                        <div className="flex gap-2 pt-1">
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() =>
                              void sendChat({
                                provided_inputs: missing.map((item) => ({
                                  index: item.index,
                                  affiliate_url: inlineLinks[item.index] || "",
                                  image_url: inlineImages[item.index] || "",
                                  allow_auto_link: false,
                                })),
                              })
                            }
                            className="flex-1 py-2 px-3 rounded-lg bg-commerce-orange text-white text-[11px] font-bold hover:bg-orange-600 disabled:opacity-50"
                          >
                            Enviar e Construir Automático
                          </button>
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() =>
                              void sendChat({
                                provided_inputs: missing.map((item) => ({
                                  index: item.index,
                                  affiliate_url: inlineLinks[item.index] || "",
                                  image_url: inlineImages[item.index] || "",
                                  allow_auto_link: true,
                                })),
                              })
                            }
                            className="py-2 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 disabled:opacity-50"
                          >
                            Sem link
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Confirmação de construção automática */}
                    {!isUser && builtActions.length > 0 && (
                      <div className="w-full rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/20 p-2.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>{builtActions.length} produto(s) e vídeo(s) prontos!</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            onNavigateStudio();
                            onOpenChange(false);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold hover:bg-emerald-700"
                        >
                          <Video className="w-3 h-3" />
                          Ver no Estúdio
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              {loading && (
                <div className="text-xs text-slate-500 dark:text-slate-400 animate-pulse">
                  Copiloto analisando e executando...
                </div>
              )}
              {errorMsg && (
                <div className="text-xs text-red-600 dark:text-red-400 font-semibold">
                  {errorMsg}
                </div>
              )}
              <div ref={endRef} />
            </div>

            {/* Atalhos rápidos + Input */}
            <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                {[
                  "Jarvis: liste os 3 produtos e gere os vídeos",
                  "Me traz 5 produtos ideais pra hoje",
                  "Foca em casa e ferramentas >= 10%",
                ].map((quick) => (
                  <button
                    key={quick}
                    type="button"
                    disabled={loading}
                    onClick={() => void sendChat({ message: quick })}
                    className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-900 hover:bg-orange-100 dark:hover:bg-orange-950/40 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 transition"
                  >
                    {quick}
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = inputText.trim();
                  if (!trimmed || loading) return;
                  setInputText("");
                  void sendChat({ message: trimmed });
                }}
                className="flex items-center gap-2"
              >
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    const finalizeVoice = () => {
                      if (silenceTimerRef.current) {
                        window.clearTimeout(silenceTimerRef.current);
                        silenceTimerRef.current = null;
                      }
                      if (recognitionRef.current) {
                        try {
                          recognitionRef.current.stop();
                        } catch {
                          // ignore stop error
                        }
                      }
                      stopAudioMeter();
                      setListening(false);
                      const spoken = latestVoiceTextRef.current.trim();
                      latestVoiceTextRef.current = "";
                      if (spoken) {
                        setInputText("");
                        void sendChat({ message: `Jarvis: ${spoken}` });
                      }
                    };

                    if (listening) {
                      finalizeVoice();
                      return;
                    }

                    stopSpeech();
                    const win = window as unknown as {
                      SpeechRecognition?: SpeechRecognitionCtor;
                      webkitSpeechRecognition?: SpeechRecognitionCtor;
                    };
                    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
                    if (!Ctor) {
                      setErrorMsg("Seu navegador não suporta comando de voz (use Chrome ou Edge).");
                      return;
                    }
                    const rec = new Ctor();
                    rec.lang = "pt-BR";
                    rec.continuous = true;
                    rec.interimResults = true;
                    rec.maxAlternatives = 1;
                    latestVoiceTextRef.current = "";

                    rec.onresult = (ev) => {
                      const chunks: string[] = [];
                      for (let i = 0; i < ev.results.length; i += 1) {
                        const txt = ev.results[i]?.[0]?.transcript || "";
                        if (txt) chunks.push(txt);
                      }
                      const combined = chunks.join(" ").replace(/\s+/g, " ").trim();
                      latestVoiceTextRef.current = combined;
                      setInputText(combined);

                      if (silenceTimerRef.current) {
                        window.clearTimeout(silenceTimerRef.current);
                      }
                      // Só envia após 2,4s seguidos de silêncio após parar de falar
                      silenceTimerRef.current = window.setTimeout(() => {
                        finalizeVoice();
                      }, 2400);
                    };
                    rec.onerror = () => {
                      if (silenceTimerRef.current) window.clearTimeout(silenceTimerRef.current);
                      stopAudioMeter();
                      setListening(false);
                    };
                    rec.onend = () => {
                      stopAudioMeter();
                      setListening(false);
                    };
                    recognitionRef.current = rec;
                    setListening(true);
                    void startAudioMeter();
                    rec.start();
                  }}
                  title={listening ? "Parar e enviar agora" : "Falar comando com Jarvis (aguarda você terminar)"}
                  aria-label="Comando de voz Jarvis"
                  className={`w-10 h-10 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                    listening
                      ? "bg-commerce-orange text-white border-commerce-orange shadow-md"
                      : "bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-commerce-orange"
                  }`}
                >
                  {listening ? (
                    <span className="inline-flex items-center justify-center gap-[3px] h-5" aria-hidden="true">
                      <span
                        className="w-[3px] rounded-full bg-white transition-[height] duration-75"
                        style={{ height: `${voiceBars[0]}px` }}
                      />
                      <span
                        className="w-[3px] rounded-full bg-white transition-[height] duration-75"
                        style={{ height: `${voiceBars[1]}px` }}
                      />
                      <span
                        className="w-[3px] rounded-full bg-white transition-[height] duration-75"
                        style={{ height: `${voiceBars[2]}px` }}
                      />
                    </span>
                  ) : (
                    <Mic className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder={listening ? "Ouvindo você falar..." : "Fale ou digite um comando para o Jarvis..."}
                  className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-commerce-orange"
                />
                <button
                  type="submit"
                  disabled={loading || !inputText.trim()}
                  className="p-2.5 rounded-xl bg-commerce-orange text-white hover:bg-orange-600 disabled:opacity-50 transition"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

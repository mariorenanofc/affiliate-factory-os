"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FileCheck2,
  Film,
  Lock,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { apiFetch, mediaUrl } from "../lib/api";
import { extrairMensagemErro } from "../lib/sanitization";

interface VisiblePartInput {
  name: string;
  position: string;
  shape: string;
  relative_size: string;
  function: string;
  critical: boolean;
}

interface IdentityProfile {
  id: number;
  product_id: number;
  variant_label: string;
  product_type: string;
  overall_shape: string;
  proportions: string;
  colors_by_part: Record<string, string>;
  material_finish: string;
  visible_units_count: number;
  visible_parts: VisiblePartInput[];
  visible_text_markings: string;
  non_product_scene_items: string[];
  excluded_accessories: string[];
  forbidden_substitutions: string[];
  allowed_movements: string[];
  unknown_details: string[];
  primary_image_url: string;
  confidence: string;
  conflict_flags: string[];
  validation_status: string;
  validation_block_reasons: string[];
}

interface AuditFrame {
  label: string;
  timestamp_sec: number;
  url: string;
}

interface ChecklistItem {
  key: string;
  label: string;
  critical: boolean;
  status: "confere" | "diverge" | "nao_da_para_ver";
}

interface ProductFidelityModalProps {
  productId: number;
  creativeJobId: number;
  productTitle: string;
  productImageUrl?: string;
  initialFidelityState?: string;
  onClose: () => void;
  onStateChanged?: (newState: string) => void;
}

const STATE_INFO: Record<string, { label: string; nextStep: string; color: string }> = {
  ficha_pendente: {
    label: "Ficha pendente",
    nextStep: "Preencha e valide a ficha física do produto na aba 1 antes de gerar o prompt.",
    color: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  },
  ficha_bloqueada: {
    label: "Ficha bloqueada",
    nextStep: "Corrija os motivos apontados na ficha para liberar a compilação do prompt.",
    color: "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300",
  },
  prompt_validado: {
    label: "Prompt validado",
    nextStep: "Gere o vídeo usando o prompt validado + foto real e depois audite os frames na aba 3.",
    color: "bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300",
  },
  gerado_aguardando_auditoria: {
    label: "Aguardando auditoria",
    nextStep: "Compare os frames com a foto real na aba 3 e confirme cada parte antes de enviar para rascunho.",
    color: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  },
  reprovado_fidelidade: {
    label: "Reprovado por fidelidade",
    nextStep: "O vídeo mudou o produto ou divergiu da foto. Ajuste a ficha/cena e regenere antes de publicar.",
    color: "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300",
  },
  aprovado_para_rascunho: {
    label: "Aprovado para rascunho",
    nextStep: "Fidelidade validada! Você já pode anexar o vídeo e enviar para rascunho.",
    color: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
  },
};

const FAILURE_OPTIONS = [
  { id: "formato", label: "Formato" },
  { id: "cor", label: "Cor" },
  { id: "material", label: "Material" },
  { id: "peca_inventada", label: "Peça inventada" },
  { id: "peca_removida", label: "Peça removida" },
  { id: "quantidade", label: "Quantidade" },
  { id: "texto_marca", label: "Texto/marca" },
  { id: "morphing", label: "Morphing" },
  { id: "variacao_errada", label: "Variação errada" },
  { id: "produto_vinculado_errado", label: "Produto vinculado errado" },
];

export function ProductFidelityModal({
  productId,
  creativeJobId,
  productTitle,
  productImageUrl,
  initialFidelityState = "ficha_pendente",
  onClose,
  onStateChanged,
}: ProductFidelityModalProps) {
  const [tab, setTab] = useState<"ficha" | "prompt" | "auditoria">("ficha");
  const [fidelityState, setFidelityState] = useState<string>(initialFidelityState);
  const [busy, setBusy] = useState<boolean>(false);
  const [notice, setNotice] = useState<string>("");
  const [blockReasons, setBlockReasons] = useState<string[]>([]);

  // Campos da ficha
  const [variantLabel, setVariantLabel] = useState<string>("");
  const [productType, setProductType] = useState<string>("");
  const [overallShape, setOverallShape] = useState<string>("");
  const [proportions, setProportions] = useState<string>("");
  const [materialFinish, setMaterialFinish] = useState<string>("");
  const [colorsText, setColorsText] = useState<string>("corpo: preto fosco");
  const [unitsCount, setUnitsCount] = useState<number>(1);
  const [partsText, setPartsText] = useState<string>(
    "parte principal | centro | formato exato da foto | tamanho integral | função principal | critica"
  );
  const [visibleTextMarkings, setVisibleTextMarkings] = useState<string>("desconhecido");
  const [nonProductItems, setNonProductItems] = useState<string>("");
  const [forbiddenText, setForbiddenText] = useState<string>("");
  const [allowedMovements, setAllowedMovements] = useState<string>(
    "câmera lenta frontal sem girar; mão tocando sem cobrir partes críticas"
  );
  const [unknownDetails, setUnknownDetails] = useState<string>(
    "parte traseira e interior não visíveis: desconhecido"
  );
  const [confidence, setConfidence] = useState<string>("medium");

  // Compilador de prompt
  const [sceneAction, setSceneAction] = useState<string>("");
  const [narrationText, setNarrationText] = useState<string>("");
  const [compiledPrompt, setCompiledPrompt] = useState<string>("");
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false);

  // Auditoria lado a lado
  const [frames, setFrames] = useState<AuditFrame[]>([]);
  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [failureTypes, setFailureTypes] = useState<string[]>([]);
  const [reviewer, setReviewer] = useState<string>("Mário");
  const [auditNotes, setAuditNotes] = useState<string>("");

  const loadData = useCallback(async () => {
    try {
      const res = await apiFetch<{
        job: { fidelity_state?: string };
        profile: IdentityProfile | null;
        checklist_template: ChecklistItem[];
      }>(`/api/creatives/${creativeJobId}/fidelity-audit`);

      if (res.job?.fidelity_state) {
        setFidelityState(res.job.fidelity_state);
      }
      if (res.profile) {
        const p = res.profile;
        setVariantLabel(p.variant_label || "");
        setProductType(p.product_type || "");
        setOverallShape(p.overall_shape || "");
        setProportions(p.proportions || "");
        setMaterialFinish(p.material_finish || "");
        setUnitsCount(p.visible_units_count || 1);
        setVisibleTextMarkings(p.visible_text_markings || "desconhecido");
        setNonProductItems((p.non_product_scene_items || []).join(", "));
        setForbiddenText((p.forbidden_substitutions || []).join("\n"));
        setAllowedMovements((p.allowed_movements || []).join("; "));
        setUnknownDetails((p.unknown_details || []).join("; "));
        setConfidence(p.confidence || "medium");
        setBlockReasons(p.validation_block_reasons || []);
        const cEntries = Object.entries(p.colors_by_part || {});
        if (cEntries.length > 0) {
          setColorsText(cEntries.map(([k, v]) => `${k}: ${v}`).join("\n"));
        }
        if ((p.visible_parts || []).length > 0) {
          setPartsText(
            p.visible_parts
              .map(
                (pt) =>
                  `${pt.name} | ${pt.position} | ${pt.shape} | ${pt.relative_size || "-"} | ${pt.function || "-"} | ${pt.critical ? "critica" : "opcional"}`
              )
              .join("\n")
          );
        }
      }
      if ((res.checklist_template || []).length > 0) {
        setChecklist(res.checklist_template);
      }
    } catch (err: unknown) {
      setNotice(extrairMensagemErro(err));
    }
  }, [creativeJobId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSaveProfile = async () => {
    setBusy(true);
    setNotice("");
    setBlockReasons([]);
    try {
      const colorsObj: Record<string, string> = {};
      for (const line of colorsText.split("\n")) {
        const [k, ...rest] = line.split(":");
        if (k && rest.length > 0) {
          colorsObj[k.trim()] = rest.join(":").trim();
        }
      }
      const parsedParts: VisiblePartInput[] = partsText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line) => {
          const cols = line.split("|").map((c) => c.trim());
          return {
            name: cols[0] || "",
            position: cols[1] || "",
            shape: cols[2] || "",
            relative_size: cols[3] || "",
            function: cols[4] || "",
            critical: (cols[5] || "critica").toLowerCase() !== "opcional",
          };
        });

      const res = await apiFetch<{ ok: boolean; profile: IdentityProfile }>(
        `/api/products/${productId}/identity-profile`,
        {
          method: "POST",
          body: JSON.stringify({
            variant_label: variantLabel,
            product_type: productType,
            overall_shape: overallShape,
            proportions,
            material_finish: materialFinish,
            colors_by_part: colorsObj,
            visible_units_count: unitsCount,
            visible_parts: parsedParts,
            visible_text_markings: visibleTextMarkings,
            non_product_scene_items: nonProductItems
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            forbidden_substitutions: forbiddenText
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean),
            allowed_movements: allowedMovements
              .split(";")
              .map((s) => s.trim())
              .filter(Boolean),
            unknown_details: unknownDetails
              .split(";")
              .map((s) => s.trim())
              .filter(Boolean),
            primary_image_url: productImageUrl || "",
            confidence,
          }),
        }
      );

      setBlockReasons(res.profile.validation_block_reasons || []);
      if (res.ok) {
        setNotice("Ficha aprovada! Agora você pode compilar o prompt na aba 2.");
        setTab("prompt");
      } else {
        setFidelityState("ficha_bloqueada");
        onStateChanged?.("ficha_bloqueada");
        setNotice("Ficha salva, mas bloqueada. Corrija os itens abaixo antes de gerar o prompt.");
      }
      await loadData();
    } catch (err: unknown) {
      setNotice(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCompilePrompt = async () => {
    setBusy(true);
    setNotice("");
    setBlockReasons([]);
    setCompiledPrompt("");
    try {
      const res = await apiFetch<{ ok: boolean; prompt: string; fidelity_state: string }>(
        `/api/products/${productId}/compile-prompt`,
        {
          method: "POST",
          body: JSON.stringify({
            creative_job_id: creativeJobId,
            scene_action: sceneAction,
            narration_text: narrationText,
          }),
        }
      );
      setCompiledPrompt(res.prompt || "");
      setFidelityState(res.fidelity_state || "prompt_validado");
      onStateChanged?.(res.fidelity_state || "prompt_validado");
      setNotice("Prompt compilado e validado com bloco de identidade imutável!");
    } catch (err: unknown) {
      setNotice(extrairMensagemErro(err));
      setFidelityState("ficha_bloqueada");
      onStateChanged?.("ficha_bloqueada");
    } finally {
      setBusy(false);
    }
  };

  const handleExtractFrames = async () => {
    setBusy(true);
    setNotice("");
    try {
      const res = await apiFetch<{ frames: AuditFrame[] }>(
        `/api/creatives/${creativeJobId}/fidelity-audit/extract-frames`,
        { method: "POST", body: JSON.stringify({}) }
      );
      setFrames(res.frames || []);
      if ((res.frames || []).length === 0) {
        setNotice("Nenhum vídeo MP4 anexado ainda ou sem frames extraíveis.");
      }
    } catch (err: unknown) {
      setNotice(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitAudit = async () => {
    setBusy(true);
    setNotice("");
    try {
      const res = await apiFetch<{ result: string; fidelity_state: string }>(
        `/api/creatives/${creativeJobId}/fidelity-audit/submit`,
        {
          method: "POST",
          body: JSON.stringify({
            checklist,
            failure_types: failureTypes,
            reviewer,
            notes: auditNotes,
          }),
        }
      );
      setFidelityState(res.fidelity_state);
      onStateChanged?.(res.fidelity_state);
      setNotice(
        res.result === "approved"
          ? "Auditoria aprovada! Criativo liberado para rascunho/publicação."
          : "Criativo reprovado por fidelidade e bloqueado. As falhas foram adicionadas às proibições."
      );
      await loadData();
    } catch (err: unknown) {
      setNotice(extrairMensagemErro(err));
    } finally {
      setBusy(false);
    }
  };

  const stMeta = STATE_INFO[fidelityState] || STATE_INFO.ficha_pendente;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3">
      <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Fidelidade ao Produto &amp; Auditoria Obrigatória
              </h3>
              <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${stMeta.color}`}>
                {stMeta.label}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              {productTitle} — <strong>Próximo passo:</strong> {stMeta.nextStep}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
          {[
            { id: "ficha" as const, label: "1. Ficha Física", icon: FileCheck2 },
            { id: "prompt" as const, label: "2. Prompt Controlado", icon: Lock },
            { id: "auditoria" as const, label: "3. Auditoria Lado a Lado", icon: Film },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                  tab === t.id
                    ? "bg-commerce-orange text-white"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                }`}
              >
                <Icon className="w-3.5 h-3.5" /> {t.label}
              </button>
            );
          })}
        </div>

        {notice && (
          <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200">
            {notice}
          </div>
        )}

        {blockReasons.length > 0 && (
          <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-3 space-y-1 text-xs text-rose-800 dark:text-rose-200">
            <div className="font-extrabold flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4" /> Bloqueios encontrados:
            </div>
            <ul className="list-disc pl-5 space-y-0.5">
              {blockReasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </div>
        )}

        {tab === "ficha" && (
          <div className="grid sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="font-bold block mb-1">Tipo físico do produto *</label>
              <input
                value={productType}
                onChange={(e) => setProductType(e.target.value)}
                placeholder="Ex.: dispenser porta-detergente de bancada"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              />
            </div>
            <div>
              <label className="font-bold block mb-1">Variação (cor/tamanho)</label>
              <input
                value={variantLabel}
                onChange={(e) => setVariantLabel(e.target.value)}
                placeholder="Ex.: Inox + Preto"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              />
            </div>
            <div>
              <label className="font-bold block mb-1">Formato geral e proporções *</label>
              <input
                value={overallShape}
                onChange={(e) => setOverallShape(e.target.value)}
                placeholder="Ex.: corpo retangular vertical com bomba larga achatada no topo"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              />
            </div>
            <div>
              <label className="font-bold block mb-1">Material e acabamento aparentes *</label>
              <input
                value={materialFinish}
                onChange={(e) => setMaterialFinish(e.target.value)}
                placeholder="Ex.: aço inox escovado e plástico preto fosco"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              />
            </div>
            <div>
              <label className="font-bold block mb-1">Cores exatas por parte (parte: cor) *</label>
              <textarea
                rows={3}
                value={colorsText}
                onChange={(e) => setColorsText(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono text-[11px]"
              />
            </div>
            <div>
              <label className="font-bold block mb-1">
                Substituições proibidas (1 por linha) *
              </label>
              <textarea
                rows={3}
                value={forbiddenText}
                onChange={(e) => setForbiddenText(e.target.value)}
                placeholder="Ex.: Não transformar bomba larga em bico redondo de saboneteira"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono text-[11px]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="font-bold block mb-1">
                Partes visíveis (nome | posição | formato | tamanho | função | critica/opcional) *
              </label>
              <textarea
                rows={3}
                value={partsText}
                onChange={(e) => setPartsText(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono text-[11px]"
              />
            </div>
            <div>
              <label className="font-bold block mb-1">Textos/marcas visíveis (ou desconhecido)</label>
              <input
                value={visibleTextMarkings}
                onChange={(e) => setVisibleTextMarkings(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              />
            </div>
            <div>
              <label className="font-bold block mb-1">Confiança da identificação</label>
              <select
                value={confidence}
                onChange={(e) => setConfidence(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
              >
                <option value="high">Alta (foto nítida, todas as partes conferidas)</option>
                <option value="medium">Média (revisada pelo dono)</option>
                <option value="low">Baixa (bloqueia até revisar)</option>
              </select>
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveProfile()}
                className="px-4 py-2 rounded-xl bg-commerce-orange text-white font-bold cursor-pointer"
              >
                {busy ? "Validando..." : "Salvar e Validar Ficha"}
              </button>
            </div>
          </div>
        )}

        {tab === "prompt" && (
          <div className="space-y-3 text-xs">
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="font-bold block mb-1">Ação simples permitida na cena</label>
                <input
                  value={sceneAction}
                  onChange={(e) => setSceneAction(e.target.value)}
                  placeholder="Ex.: mão pressiona levemente o topo sem cobrir a parte frontal"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">Narração para validar (sem preço/frete)</label>
                <input
                  value={narrationText}
                  onChange={(e) => setNarrationText(e.target.value)}
                  placeholder="Cole a narração para checar consistência com a ficha"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
                />
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCompilePrompt()}
              className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold cursor-pointer"
            >
              {busy ? "Compilando..." : "Compilar e Validar Prompt"}
            </button>
            {compiledPrompt && (
              <div className="space-y-2">
                <textarea
                  readOnly
                  rows={8}
                  value={compiledPrompt}
                  className="w-full rounded-xl border border-emerald-400 dark:border-emerald-700 bg-slate-50 dark:bg-slate-900 p-3 font-mono text-[11px]"
                />
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(compiledPrompt);
                    setCopiedPrompt(true);
                    setTimeout(() => setCopiedPrompt(false), 2000);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedPrompt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedPrompt ? "Prompt Validado Copiado!" : "Copiar Prompt Validado"}
                </button>
              </div>
            )}
          </div>
        )}

        {tab === "auditoria" && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold">Comparação: Foto Real vs Frames Extraídos</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleExtractFrames()}
                className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 font-bold cursor-pointer"
              >
                Extrair frames do vídeo
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="rounded-xl border border-emerald-400 p-2 text-center space-y-1">
                <div className="text-[10px] font-bold text-emerald-600">FOTO REFERÊNCIA</div>
                {productImageUrl ? (
                  <img src={mediaUrl(productImageUrl)} alt="" className="w-full h-28 object-cover rounded-lg" />
                ) : (
                  <div className="h-28 bg-slate-100 dark:bg-slate-800 rounded-lg flex items-center justify-center">Sem foto</div>
                )}
              </div>
              {frames.map((fr) => (
                <div key={fr.label} className="rounded-xl border border-slate-200 dark:border-slate-700 p-2 text-center space-y-1">
                  <div className="text-[10px] font-bold uppercase">{fr.label} ({fr.timestamp_sec}s)</div>
                  <img src={mediaUrl(fr.url)} alt={fr.label} className="w-full h-28 object-cover rounded-lg" />
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <div className="font-bold">Checklist da Ficha (&ldquo;Não dá para ver&rdquo; não aprova):</div>
              {checklist.map((item, idx) => (
                <div key={item.key} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5">
                  <span>
                    {item.label}{" "}
                    {item.critical && <strong className="text-rose-500">(Crítico)</strong>}
                  </span>
                  <div className="flex items-center gap-1">
                    {(["confere", "diverge", "nao_da_para_ver"] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() =>
                          setChecklist((prev) =>
                            prev.map((c, i) => (i === idx ? { ...c, status: st } : c))
                          )
                        }
                        className={`px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                          item.status === st
                            ? st === "confere"
                              ? "bg-emerald-600 text-white"
                              : st === "diverge"
                              ? "bg-rose-600 text-white"
                              : "bg-amber-600 text-white"
                            : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {st === "confere" ? "Confere" : st === "diverge" ? "Diverge" : "Não dá para ver"}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-1.5">
              <div className="font-bold">Se reprovar, marque o(s) tipo(s) de falha:</div>
              <div className="flex flex-wrap gap-1.5">
                {FAILURE_OPTIONS.map((f) => {
                  const active = failureTypes.includes(f.id);
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() =>
                        setFailureTypes((prev) =>
                          active ? prev.filter((x) => x !== f.id) : [...prev, f.id]
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        active
                          ? "bg-rose-600 text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="font-bold block mb-1">Revisor humano *</label>
                <input
                  value={reviewer}
                  onChange={(e) => setReviewer(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">Observações</label>
                <input
                  value={auditNotes}
                  onChange={(e) => setAuditNotes(e.target.value)}
                  placeholder="Ex.: bomba mudou no frame do meio"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSubmitAudit()}
                className="px-4 py-2 rounded-xl bg-commerce-orange text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {fidelityState === "aprovado_para_rascunho" ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : (
                  <AlertTriangle className="w-4 h-4" />
                )}
                Registrar Auditoria Humana
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

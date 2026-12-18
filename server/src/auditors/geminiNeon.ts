import type { AppConfig } from "../config.js";
import {
  buildUserPrompt,
  safeParseAuditJson,
  SYSTEM_AUDIT_PROMPT,
  type AuditPromptPacket,
  type ModelAuditResult,
} from "./types.js";

export async function runGeminiNeonAudit(cfg: AppConfig, packet: AuditPromptPacket): Promise<ModelAuditResult> {
  if (!cfg.geminiApiKey) {
    return {
      model_slot: "gemini_neon_high",
      model_id: cfg.geminiNeonModel,
      reasoning_effort: cfg.geminiNeonThinkingLevel,
      audit_mode: "unconfigured",
      verdict: "needs_review",
      confidence: 0,
      severity_score: packet.forensic_score,
      reasoning_en: `Awaiting live GEMINI_API_KEY to execute ${cfg.geminiNeonModel} (${cfg.geminiNeonThinkingLevel}). Deterministic forensic scan is already completed and shown below.`,
      reasoning_zh: `尚未配置 GEMINI_API_KEY，暂未调用 ${cfg.geminiNeonModel}（${cfg.geminiNeonThinkingLevel}）。确定性源数据取证扫描已完成并展示在下方。`,
      key_findings: [],
      raw_response: { status: "unconfigured" },
    };
  }

  const endpoint = `${cfg.geminiBaseUrl}/models/${encodeURIComponent(cfg.geminiNeonModel)}:generateContent?key=${encodeURIComponent(cfg.geminiApiKey)}`;
  const userPrompt = buildUserPrompt(packet);

  try {
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_AUDIT_PROMPT }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          thinkingConfig: { thinkingLevel: cfg.geminiNeonThinkingLevel },
        },
      }),
    });
    if (!resp.ok) {
      const errTxt = await resp.text();
      throw new Error(`Gemini API HTTP ${resp.status}: ${errTxt.slice(0, 300)}`);
    }
    const data = (await resp.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("\n") ?? "{}";
    const parsed = safeParseAuditJson(text);
    return {
      model_slot: "gemini_neon_high",
      model_id: cfg.geminiNeonModel,
      reasoning_effort: cfg.geminiNeonThinkingLevel,
      audit_mode: "live_api",
      ...parsed,
      raw_response: data as Record<string, unknown>,
    };
  } catch (err) {
    return {
      model_slot: "gemini_neon_high",
      model_id: cfg.geminiNeonModel,
      reasoning_effort: cfg.geminiNeonThinkingLevel,
      audit_mode: "live_api",
      verdict: "error",
      confidence: 0,
      severity_score: packet.forensic_score,
      reasoning_en: `Live call to ${cfg.geminiNeonModel} failed: ${String(err)}`,
      reasoning_zh: `调用 ${cfg.geminiNeonModel} 实时接口失败：${String(err)}`,
      key_findings: [],
      raw_response: { error: String(err) },
    };
  }
}

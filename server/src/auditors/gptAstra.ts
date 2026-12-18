import type { AppConfig } from "../config.js";
import {
  buildUserPrompt,
  safeParseAuditJson,
  SYSTEM_AUDIT_PROMPT,
  type AuditPromptPacket,
  type ModelAuditResult,
} from "./types.js";

export async function runGptAstraAudit(cfg: AppConfig, packet: AuditPromptPacket): Promise<ModelAuditResult> {
  if (!cfg.openaiApiKey) {
    return {
      model_slot: "gpt_astra_high",
      model_id: cfg.gptAstraModel,
      reasoning_effort: cfg.gptAstraReasoningEffort,
      audit_mode: "unconfigured",
      verdict: "needs_review",
      confidence: 0,
      severity_score: packet.forensic_score,
      reasoning_en: `Awaiting live OPENAI_API_KEY to execute ${cfg.gptAstraModel} (${cfg.gptAstraReasoningEffort}). Deterministic forensic scan is already completed and shown below.`,
      reasoning_zh: `尚未配置 OPENAI_API_KEY，暂未调用 ${cfg.gptAstraModel}（${cfg.gptAstraReasoningEffort}）。确定性源数据取证扫描已完成并展示在下方。`,
      key_findings: [],
      raw_response: { status: "unconfigured" },
    };
  }

  const userPrompt = buildUserPrompt(packet);
  const headers = {
    Authorization: `Bearer ${cfg.openaiApiKey}`,
    "Content-Type": "application/json",
  };

  try {
    // Primary: OpenAI Responses API with high reasoning effort
    const resp = await fetch(`${cfg.openaiBaseUrl}/responses`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: cfg.gptAstraModel,
        reasoning: { effort: cfg.gptAstraReasoningEffort },
        input: [
          { role: "system", content: SYSTEM_AUDIT_PROMPT },
          { role: "user", content: userPrompt },
        ],
        text: { format: { type: "json_object" } },
      }),
    });

    if (resp.ok) {
      const data = (await resp.json()) as Record<string, unknown>;
      const outputText =
        typeof data.output_text === "string"
          ? data.output_text
          : extractResponsesOutputText(data);
      const parsed = safeParseAuditJson(outputText);
      return {
        model_slot: "gpt_astra_high",
        model_id: cfg.gptAstraModel,
        reasoning_effort: cfg.gptAstraReasoningEffort,
        audit_mode: "live_api",
        ...parsed,
        raw_response: data,
      };
    }

    // Fallback: OpenAI Chat Completions API
    const chatResp = await fetch(`${cfg.openaiBaseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: cfg.gptAstraModel,
        reasoning_effort: cfg.gptAstraReasoningEffort,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_AUDIT_PROMPT },
          { role: "user", content: userPrompt },
        ],
      }),
    });
    if (!chatResp.ok) {
      const errTxt = await chatResp.text();
      throw new Error(`OpenAI API HTTP ${chatResp.status}: ${errTxt.slice(0, 300)}`);
    }
    const chatData = (await chatResp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = chatData.choices?.[0]?.message?.content ?? "{}";
    const parsed = safeParseAuditJson(content);
    return {
      model_slot: "gpt_astra_high",
      model_id: cfg.gptAstraModel,
      reasoning_effort: cfg.gptAstraReasoningEffort,
      audit_mode: "live_api",
      ...parsed,
      raw_response: chatData as Record<string, unknown>,
    };
  } catch (err) {
    return {
      model_slot: "gpt_astra_high",
      model_id: cfg.gptAstraModel,
      reasoning_effort: cfg.gptAstraReasoningEffort,
      audit_mode: "live_api",
      verdict: "error",
      confidence: 0,
      severity_score: packet.forensic_score,
      reasoning_en: `Live call to ${cfg.gptAstraModel} failed: ${String(err)}`,
      reasoning_zh: `调用 ${cfg.gptAstraModel} 实时接口失败：${String(err)}`,
      key_findings: [],
      raw_response: { error: String(err) },
    };
  }
}

function extractResponsesOutputText(data: Record<string, unknown>): string {
  const output = data.output;
  if (!Array.isArray(output)) return "{}";
  for (const item of output) {
    const content = (item as { content?: Array<{ type?: string; text?: string }> })?.content;
    if (Array.isArray(content)) {
      for (const c of content) {
        if (typeof c.text === "string") return c.text;
      }
    }
  }
  return "{}";
}

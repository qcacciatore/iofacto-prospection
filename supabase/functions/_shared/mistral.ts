// Appel au LLM (Mistral, API chat completions) avec sortie JSON contrainte par schéma.
// Clé : secret Supabase MISTRAL_API_KEY (jamais en base, jamais dans le dépôt).
import { buildUserPrompt, type DraftLead, OUTPUT_SCHEMA, SYSTEM_PROMPT } from "./draft.ts";

export const MISTRAL_URL = "https://api.mistral.ai/v1/chat/completions";

export class LlmError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
  }
}

export async function generateHook(
  lead: DraftLead,
  opts: { apiKey: string; model: string; fetchFn?: typeof fetch; timeoutMs?: number },
): Promise<{ raw: unknown; model: string; usage: unknown }> {
  const fetchFn = opts.fetchFn ?? fetch;
  let res: Response;
  try {
    res = await fetchFn(MISTRAL_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${opts.apiKey}` },
      body: JSON.stringify({
        model: opts.model,
        temperature: 0.4,
        max_tokens: 600,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: buildUserPrompt(lead) },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: "accroche_prospection", schema: OUTPUT_SCHEMA, strict: true },
        },
      }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
    });
  } catch (e) {
    throw new LlmError("réseau : " + (e as Error).message, true);
  }
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    // 429 / 5xx : réessayable ; 401 / 400 : configuration à corriger.
    throw new LlmError(`HTTP ${res.status} : ${body}`, res.status === 429 || res.status >= 500);
  }
  const data = await res.json();
  const choice = data?.choices?.[0];
  if (choice?.finish_reason && choice.finish_reason !== "stop") {
    throw new LlmError("réponse incomplète : " + choice.finish_reason, true);
  }
  const content = choice?.message?.content;
  const text = typeof content === "string"
    ? content
    : Array.isArray(content) ? content.map((c: { text?: string }) => c.text ?? "").join("") : "";
  try {
    return { raw: JSON.parse(text), model: data?.model ?? opts.model, usage: data?.usage ?? null };
  } catch {
    throw new LlmError("JSON invalide", true);
  }
}

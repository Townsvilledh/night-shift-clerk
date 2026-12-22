/**
 * Model route for the Omega agents, in order of preference:
 *   1. GROQ_API_KEY set      -> Groq (free tier), openai/gpt-oss-120b by default
 *   2. NIGHTCLERK_MODEL=echo -> Omega's built-in echo backend (offline, no key)
 *   3. otherwise             -> Pollinations' keyless anonymous tier, through
 *      a small BYO Omega provider adapter (below), because that endpoint
 *      serves chat completions at POST /openai rather than the usual
 *      /v1/chat/completions shape. It is rate-limited to roughly one reply
 *      per 45s per network, which is plenty for one analyst call per cycle;
 *      the adapter waits out a 402 once, the workflow retries after that,
 *      and the crew falls back to deterministic ranking if the model never
 *      answers. The fallback is recorded, never hidden.
 *
 * The chosen route is written into every run log. Nothing is dressed up:
 * if the echo backend ran, the log says echo.
 */
import { EchoModelProvider, chatCompletionsModel } from "@future-agi/omega-core";

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

/** Omega ModelProvider adapter for Pollinations' keyless anonymous tier. */
export class PollinationsProvider {
  id = "pollinations";
  supports = ["text"];
  billing = "free";
  billingSource = "caller";
  requestModel = "openai";

  constructor(fetchFn = fetch) {
    this.fetchFn = fetchFn;
  }

  async generate(request) {
    // The anonymous tier's chat-completions alias was rejecting its own model
    // names when this was built (2026-12-22); its plain text endpoint is the
    // reliable keyless route, so the conversation is flattened into one prompt.
    const prompt = request.messages
      .map((message) => {
        const content = typeof message.content === "string" ? message.content : JSON.stringify(message.content);
        return message.role === "system" ? content : `${message.role}: ${content}`;
      })
      .join("\n\n");
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const response = await this.fetchFn(
        `https://text.pollinations.ai/${encodeURIComponent(prompt)}?model=openai`,
        { signal: AbortSignal.timeout(120_000) }
      );
      const text = (await response.text()).trim();
      if (response.ok && text && !/^Free limit reached/i.test(text)) {
        return { content: text, raw: { model: "openai", route: "text.pollinations.ai GET" } };
      }
      // The anonymous tier paces replies per network; waiting is the protocol.
      if (attempt < 3) {
        await sleep(55_000);
        continue;
      }
      throw new Error(`Pollinations keyless tier: ${text.slice(0, 200) || `HTTP ${response.status}`}`);
    }
    throw new Error("Pollinations keyless tier: still rate-limited after waiting");
  }
}

export function chooseModel(env = process.env) {
  if (env.GROQ_API_KEY) {
    const model = env.NIGHTCLERK_GROQ_MODEL ?? "openai/gpt-oss-120b";
    return {
      id: "groq",
      label: `Groq ${model} (GROQ_API_KEY)`,
      provider: chatCompletionsModel({
        id: "groq",
        baseUrl: "https://api.groq.com/openai/v1",
        apiKey: env.GROQ_API_KEY,
        model
      })
    };
  }
  if (env.NIGHTCLERK_MODEL === "echo") {
    return { id: "echo", label: "Omega echo backend (offline, no key)", provider: new EchoModelProvider() };
  }
  return {
    id: "pollinations",
    label: "Pollinations keyless anonymous tier (model: openai, BYO Omega adapter)",
    provider: new PollinationsProvider()
  };
}

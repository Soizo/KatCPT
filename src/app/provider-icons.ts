/** Monochrome provider marks. The sprite is vendored from opencode (see
 * provider-icons/README.md); every symbol paints in `currentColor`, so the
 * mark follows the surrounding text color. Provider ids come from models.dev,
 * which opencode's set is built against; variants share a brand mark and
 * unknown ids fall back to the generic sparkle. */

/** Symbols present in provider-icons/sprite.svg. Keep this in sync when the
 * sprite is updated: an id missing here would render an empty <use>. */
const ICON_IDS = new Set(
  `302ai abacus aihubmix alibaba alibaba-cn amazon-bedrock anthropic azure
  azure-cognitive-services bailing baseten berget cerebras chutes claude-agent
  cloudferro-sherlock cloudflare-ai-gateway cloudflare-workers-ai cohere
  cortecs deepinfra deepseek digitalocean evroc fastrouter fireworks-ai
  firmware friendli github-copilot github-models gitlab google google-ai-plan
  google-vertex google-vertex-anthropic groq helicone huggingface iflowcn
  inception inference io-net jiekou kilo kimi-for-coding
  kuae-cloud-coding-plan llama lmstudio lucidquery meganova meituan meta
  minimax minimax-cn minimax-cn-coding-plan minimax-coding-plan mistral moark
  modelscope moonshotai moonshotai-cn morph nano-gpt nebius nova novita-ai
  nvidia ollama-cloud openai opencode opencode-go openrouter ovhcloud
  perplexity poe privatemode-ai qihang-ai qiniu-ai reflection requesty
  sap-ai-core scaleway siliconflow siliconflow-cn stackit stepfun submodel
  synthetic tencent thinkingmachines togetherai upstage v0 venice vercel
  vivgrid vultr wandb xai xiaomi zai zai-coding-plan zenmux zhipuai
  zhipuai-coding-plan
  `
    .trim()
    .split(/\s+/),
);

/** Provider variants that ship no separate mark but share a brand's. */
const ALIASES: Record<string, string> = {
  "alibaba-coding-plan": "alibaba",
  "alibaba-coding-plan-cn": "alibaba-cn",
  "alibaba-token-plan": "alibaba",
  "alibaba-token-plan-cn": "alibaba-cn",
  "kimi-code-plan-cn": "kimi-for-coding",
  "kimi-code-plan-global": "kimi-for-coding",
  "perplexity-agent": "perplexity",
  "stepfun-ai": "stepfun",
  "stepfun-ai-step-plan": "stepfun",
  "stepfun-step-plan": "stepfun",
  "tencent-coding-plan": "tencent",
  "tencent-token-plan": "tencent",
  "tencent-token-plan-intl": "tencent",
  "tencent-tokenhub": "tencent",
  "xiaomi-token-plan-ams": "xiaomi",
  "xiaomi-token-plan-cn": "xiaomi",
  "xiaomi-token-plan-sgp": "xiaomi",
};

const FALLBACK_ICON = "synthetic";

/** The sprite symbol for a provider id: an alias, the id itself, or the
 * generic sparkle when models.dev lists a provider we have no mark for. */
export const providerIconId = (id: string): string =>
  ALIASES[id] ?? (ICON_IDS.has(id) ? id : FALLBACK_ICON);

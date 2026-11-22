/**
 * Picks the provider for a run, or says why AI is off. A missing key is normal (fork pull
 * requests get no secrets), so it turns AI off with a message instead of failing the run.
 */
import type { Config } from "../config.js";
import { AnthropicProvider } from "./anthropic.js";
import type { Provider } from "./provider.js";

export function providerFor(
  ai: Config["ai"],
  env: NodeJS.ProcessEnv = process.env,
): Provider | { off: string } {
  if (!ai.enabled) return { off: "turned off (ai.enabled is false or --no-ai was given)" };
  if (ai.maxCalls === 0 || ai.maxMutants === 0)
    return { off: "turned off (ai.maxCalls or ai.maxMutants is 0)" };
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) return { off: "no ANTHROPIC_API_KEY set (fork pull requests get no secrets)" };
  return new AnthropicProvider({
    apiKey,
    model: ai.model,
    ...(env.ANTHROPIC_BASE_URL ? { baseUrl: env.ANTHROPIC_BASE_URL } : {}),
    ...(env.ANTHROPIC_WORKSPACE_ID ? { workspaceId: env.ANTHROPIC_WORKSPACE_ID } : {}),
  });
}

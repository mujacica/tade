// Providers by the name a person knows them by. Anything else is shown as it is named.
// One reader for the window and the node, so their labels cannot drift apart.

const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Gemini',
  'google-vertex': 'Vertex AI',
  azure: 'Azure OpenAI',
  'github-copilot': 'Copilot',
  openrouter: 'OpenRouter',
  'vercel-ai-gateway': 'AI Gateway',
  groq: 'Groq',
  cerebras: 'Cerebras',
  xai: 'xAI',
  mistral: 'Mistral',
  deepseek: 'DeepSeek',
  fireworks: 'Fireworks',
  together: 'Together',
  huggingface: 'Hugging Face',
  zai: 'Z.ai',
  moonshotai: 'Moonshot',
  minimax: 'MiniMax',
  nvidia: 'NVIDIA',
  ollama: 'Ollama',
  'claude-code': 'Claude',
  'openai-codex': 'ChatGPT',
  endpoint: 'Custom endpoint',
  family: 'Families',
}

/** A provider as a person calls it. */
export function providerName(provider: string): string {
  return PROVIDER_NAMES[provider] ?? provider
}

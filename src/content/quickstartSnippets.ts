/** Commands and config fragments the local gateway actually accepts. */

export interface QuickstartSnippets {
  port: number;
  origin: string;
  install: string;
  source: string;
  claudeJson: string;
  claudeShell: string;
  codexToml: string;
  codexShell: string;
  cursorJson: string;
  openaiShell: string;
  healthCurl: string;
  modelsCurl: string;
}

export function buildQuickstartSnippets(port: number): QuickstartSnippets {
  const origin = `http://127.0.0.1:${port}`;
  const picaStart = port === 3425 ? 'pica start' : `pica start --port=${port}`;
  const npmStart = port === 3425 ? 'npm start' : `PICA_PORT=${port} npm start`;

  return {
    port,
    origin,
    install: `curl -fsSL https://raw.githubusercontent.com/lurui1997/pica/main/install.sh | sh\n${picaStart}`,
    source: `git clone https://github.com/lurui1997/pica.git\ncd pica\nnpm install\nnpm run build\n${npmStart}`,
    claudeJson: `{
  "env": {
    "ANTHROPIC_BASE_URL": "${origin}",
    "ANTHROPIC_API_KEY": "pica",
    "PICA_MANAGED": "1"
  }
}`,
    claudeShell: `export ANTHROPIC_BASE_URL=${origin}\nexport ANTHROPIC_API_KEY=pica`,
    codexToml: `model_provider = "pica"

[model_providers.pica]
name = "Pica Local Gateway"
base_url = "${origin}/v1"
wire_api = "responses"
env_key = "PICA_GATEWAY_KEY"`,
    codexShell: `export PICA_GATEWAY_KEY=pica`,
    cursorJson: `{
  "env": {
    "OPENAI_BASE_URL": "${origin}/v1",
    "OPENAI_API_KEY": "pica",
    "PICA_MANAGED": "1"
  }
}`,
    openaiShell: `export OPENAI_BASE_URL=${origin}/v1\nexport OPENAI_API_KEY=pica`,
    healthCurl: `curl -sS ${origin}/api/health`,
    modelsCurl: `curl -sS ${origin}/v1/models`,
  };
}

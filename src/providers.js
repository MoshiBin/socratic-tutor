import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { conforms, modelSchema } from './contracts.js';

export class ProviderError extends Error {}

// Use the CLI's local account and system networking. Do not forward the
// launching shell's API keys, other integration tokens or agent session IDs.
const accountEnvironment = [
  'HOME', 'PATH', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TMPDIR',
  'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME',
  'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS',
  'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy'
];

function run(command, args, cwd, prompt, limit = 95000) {
  const probe = prompt === undefined;
  const env = Object.fromEntries(accountEnvironment.filter(key => process.env[key] !== undefined)
    .map(key => [key, process.env[key]]));
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd, env, detached: true, stdio: probe ? 'ignore' : ['pipe', 'pipe', 'ignore']
    });
    let stdout = '';
    let fault;
    function stop(message) {
      if (fault) return;
      fault = new ProviderError(message);
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      }
    }
    const timer = setTimeout(() => stop('The tutor timed out. Retry this turn or choose another provider.'), probe ? 5000 : limit);
    child.once('error', error => {
      fault = new ProviderError(error.code === 'ENOENT' ? 'The selected tutor CLI is missing from PATH.' : 'Could not launch the tutor CLI.');
    });
    child.once('close', code => {
      clearTimeout(timer);
      if (fault) reject(fault);
      else if (code !== 0) reject(new ProviderError('The tutor CLI failed. Check its sign-in and usage limits, or choose another model or provider.'));
      else resolve(stdout);
    });
    if (probe) return;
    child.stdout.setEncoding('utf8').on('data', data => {
      if (fault) return;
      stdout += data;
      if (stdout.length > 2_000_000) stop('The tutor returned too much data. Retry this turn.');
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

export async function providerStatus() {
  const [codex, claude] = await Promise.allSettled([
    run('codex', ['login', 'status'], tmpdir()),
    run('claude', ['--safe-mode', '--setting-sources', '', 'auth', 'status'], tmpdir())
  ]);
  return { codex: codex.status === 'fulfilled', claude: claude.status === 'fulfilled' };
}

// Claude Code has no command that lists models, so add new releases here, newest first.
const claudeFamilies = [
  ['fable', 'Most capable. May need usage credits', ['5-2', '5-1', '5']],
  ['opus', 'Deep reasoning', ['5-6', '5-5', '5', '4-8', '4-7', '4-6', '4-5']],
  ['sonnet', 'Balanced speed and depth', ['5-6', '5-5', '5', '4-6']],
  ['haiku', 'Fastest', ['5-5', '4-5']]
];
const claudeModels = claudeFamilies.flatMap(([family, note, versions]) =>
  versions.map(version => ({ id: `claude-${family}-${version}`, note })));

// An unreadable Codex catalog leaves only the CLI's default model to choose.
export async function providerModels() {
  let codex = [];
  try {
    const catalog = JSON.parse(await run('codex', ['debug', 'models'], tmpdir(), '', 10000));
    codex = catalog.models.filter(model => model.visibility === 'list' && conforms(modelSchema, model.slug))
      .map(model => ({ id: model.slug, note: String(model.description ?? '').replace(/\.$/, '') }));
  } catch {}
  return { codex, claude: claudeModels };
}

const adapters = {
  async codex(prompt, schema, cwd, model) {
    const output = join(cwd, 'response.json');
    const contract = join(cwd, 'schema.json');
    await writeFile(contract, JSON.stringify(schema));
    const events = await run('codex', [
      'exec', '-c', 'approval_policy="never"', '--ignore-user-config', '--ephemeral',
      '--sandbox', 'read-only', '--skip-git-repo-check', '--web-search', 'disabled',
      '--no-subagents', '--no-read-memories', '--disable', 'shell_tool', '--disable', 'unified_exec',
      '--disable', 'plugins', '--disable', 'hooks', '--disable', 'multi_agent_v2',
      '--disable', 'image_generation', '--disable', 'view_image',
      '--effort', 'low', ...(model ? ['--model', model] : []), '--json', '--output-schema', contract, '-o', output, '-'
    ], cwd, prompt);
    const started = events.split('\n').filter(Boolean).map(line => JSON.parse(line))
      .find(event => event.type === 'thread.started');
    if ((await stat(output)).size > 256_000) throw new ProviderError('The tutor returned too much data. Retry this turn.');
    return { value: JSON.parse(await readFile(output, 'utf8')), ref: started?.thread_id };
  },
  async claude(prompt, schema, cwd, model) {
    const output = await run('claude', [
      '--print', '--safe-mode', '--output-format', 'json', '--json-schema', JSON.stringify(schema),
      '--tools', '', '--strict-mcp-config', '--setting-sources', '',
      '--permission-mode', 'dontAsk', '--no-session-persistence', ...(model ? ['--model', model] : [])
    ], cwd, prompt);
    const result = JSON.parse(output);
    if (result.is_error || result.subtype !== 'success') throw new ProviderError('Claude Code did not finish the request.');
    return { value: result.structured_output, ref: result.session_id };
  }
};

export async function callAgent(provider, prompt, schema, model) {
  const cwd = await mkdtemp(join(tmpdir(), 'socratic-agent-'));
  try {
    const { value, ref } = await adapters[provider](prompt, schema, cwd, model);
    if (!conforms(schema, value)) throw new ProviderError('The tutor returned an invalid response. Retry this turn.');
    return { value, ref: typeof ref === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(ref) ? ref : null };
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError('The tutor did not return valid lesson data. Retry this turn.');
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

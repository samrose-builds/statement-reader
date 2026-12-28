// Calls Claude through the Claude Code command line, with no tools and no saved session.
import { execFile } from 'node:child_process';

export const askWith = (model) => (system, prompt, schema) => new Promise((resolve, reject) => {
  const args = ['-p', '--model', model, '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence',
    '--output-format', 'json', '--system-prompt', system, '--json-schema', JSON.stringify(schema)];
  const child = execFile('claude', args, { maxBuffer: 1e7, timeout: 170000 }, (error, stdout) => {
    if (error) return reject(error);
    const out = JSON.parse(stdout);
    if (out.is_error) return reject(new Error(out.result));
    resolve(out.structured_output ?? JSON.parse(out.result));
  });
  child.stdin.end(prompt);
});

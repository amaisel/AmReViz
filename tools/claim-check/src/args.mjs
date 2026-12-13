// Command-line parsing for the claim checker.

export const VALUE_OPTIONS = new Set(['backend', 'model', 'llm-args', 'base-url', 'max-chars', 'delay-ms', 'only', 'out', 'results', 'labels']);

export function parseArgs(argv) {
  const [command = 'help', ...rest] = argv;
  const opts = { command };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
    const eq = a.indexOf('=');
    const name = eq === -1 ? a.slice(2) : a.slice(2, eq);
    const key = name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (eq !== -1) {
      opts[key] = a.slice(eq + 1);
      continue;
    }
    const next = rest[i + 1];
    if (VALUE_OPTIONS.has(name)) {
      // These always take the next argument, even one that starts with -- (e.g. --llm-args "--no-stream").
      if (next === undefined) throw new Error(`--${name} needs a value`);
      opts[key] = next;
      i++;
    } else if (next === undefined || next.startsWith('--')) opts[key] = true;
    else {
      opts[key] = next;
      i++;
    }
  }
  return opts;
}

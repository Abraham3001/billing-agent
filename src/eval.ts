// Runs every scenario against a fresh store and grades it. Usage: node src/eval.ts [--only id] [--repeat n]
import { writeFile } from 'node:fs/promises';
import { MODEL, runAgent } from './agent.ts';
import { SCENARIOS } from './scenarios.ts';
import { Store } from './store.ts';

const arg = (k: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined);
const only = arg('--only');
const repeat = Number(arg('--repeat') ?? 1);
const rows: Record<string, unknown>[] = [];
let passed = 0, total = 0;
const tot = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ms: 0, tools: 0, approvalsAsked: 0 };

for (const sc of SCENARIOS.filter((s) => !only || s.id === only)) {
  for (let r = 0; r < repeat; r++) {
    const store = new Store();
    sc.setup?.(store);
    const before = store.state.facturas.length;
    const follow = [...(sc.followUps ?? [])];
    let result;
    try {
      result = await runAgent(sc.prompt, {
        store,
        approve: async () => sc.approve === 'yes',
        nextUserMessage: async () => follow.shift() ?? null,
      });
    } catch (e) {
      rows.push({ id: sc.id, pass: false, failures: [`exception: ${(e as Error).message}`] });
      total++;
      continue;
    }
    const failures = sc.checks({ store, result, newInvoices: store.state.facturas.slice(before) }).filter((x): x is string => !!x);
    const ok = failures.length === 0;
    passed += ok ? 1 : 0;
    total++;
    tot.input += result.usage.input; tot.output += result.usage.output; tot.cacheRead += result.usage.cacheRead; tot.cacheWrite += result.usage.cacheWrite;
    tot.ms += result.ms; tot.tools += result.trace.length; tot.approvalsAsked += result.trace.filter((t) => t.approval).length;
    rows.push({ id: sc.id, what: sc.what, pass: ok, failures, tools: result.trace.map((t) => t.tool + (t.approval ? (t.approval.approved ? '✓' : '✗') : '') + (t.ok ? '' : '!')), turns: result.turns, ms: result.ms, usage: result.usage, answer: result.text });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${sc.id.padEnd(20)} ${(result.ms / 1000).toFixed(1).padStart(5)} s  ${result.trace.map((t) => t.tool).join(' → ')}${ok ? '' : '\n      ' + failures.join('; ')}`);
  }
}
console.log(`\n${MODEL}: ${passed}/${total} scenarios passed · ${tot.tools} tool calls · ${tot.approvalsAsked} approvals asked · mean ${(tot.ms / total / 1000).toFixed(1)} s`);
console.log(`tokens: input ${tot.input}, output ${tot.output}, cache read ${tot.cacheRead}, cache write ${tot.cacheWrite}`);
await writeFile(new URL('../data/eval-results.json', import.meta.url), JSON.stringify({ model: MODEL, passed, total, totals: tot, rows }, null, 2) + '\n');

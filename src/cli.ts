// Interactive chat: node --env-file=.env src/cli.ts
import { createInterface } from 'node:readline/promises';
import { runAgent } from './agent.ts';
import type Anthropic from '@anthropic-ai/sdk';
import { Store } from './store.ts';

const rl = createInterface({ input: process.stdin, output: process.stdout });
const store = new Store();
let history: Anthropic.MessageParam[] = [];
console.log('Facturín back-office agent. Try: "Factúrale a Andrea Morales 3 horas de soporte". Ctrl+C to exit.\n');
for (;;) {
  const q = (await rl.question('> ')).trim();
  if (!q) continue;
  const r = await runAgent(q, {
    store,
    history,
    approve: async (summary) => (await rl.question(`\n  APPROVE? ${summary}\n  [y/N] `)).trim().toLowerCase().startsWith('y'),
    onStep: (s) => console.log(`  · ${s.tool} ${JSON.stringify(s.input)} -> ${s.ok ? 'ok' : 'error'}`),
  });
  history = r.history;
  console.log(`\n${r.text}\n`);
}

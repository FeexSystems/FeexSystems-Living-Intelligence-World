import { readFileSync } from 'node:fs';
const AXE = readFileSync('C:/Users/Ramos/FeexSystems-Living-Intelligence-World/node_modules/axe-core/axe.min.js', 'utf8');

export default async function run(page) {
  await page.setContent(`<!doctype html><html><body>
    <button id="a" aria-label="LAB OVERVIEW"><span aria-hidden="true">1</span>OVERVIEW</button>
    <button id="b" aria-label="1 OVERVIEW LAB"><span aria-hidden="true">1</span>OVERVIEW</button>
    <button id="c" aria-label="LAB 1 OVERVIEW"><span aria-hidden="true">1</span>OVERVIEW</button>
    <button id="d" aria-label="OVERVIEW"><span aria-hidden="true">1</span>OVERVIEW</button>
    <button id="e" aria-label="LAB OVERVIEW"><span data-n="1" style="--n:1"></span>OVERVIEW</button>
    <button id="f" aria-label="LAB COMMAND — Sovereign Command Centre"><span aria-hidden="true">3</span>COMMAND<span aria-hidden="true"> •</span></button>
    <button id="g" aria-label="COMMAND"><span aria-hidden="true">3</span>COMMAND</button>
    <button id="h" aria-label="LAB OVERVIEW — overview"><span aria-hidden="true">1</span>OVERVIEW</button>
    <button id="i" aria-label="LAB OVERVIEW 1"><span aria-hidden="true">1</span>OVERVIEW</button>
  </body></html>`);
  await page.evaluate(AXE);
  return page.evaluate(async () => {
    const out = {};
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']) {
      const el = document.getElementById(id);
      const r = await window.axe.run(el, { runOnly: ['label-content-name-mismatch'] });
      out[id] = {
        aria: el.getAttribute('aria-label'),
        visible: el.textContent,
        violations: r.violations.length,
      };
    }
    return out;
  });
}

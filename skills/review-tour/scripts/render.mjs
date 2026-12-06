#!/usr/bin/env node
// Render a tour (written by the agent) plus collected changes into one self-contained HTML page.
// Zero dependencies. Usage: node render.mjs [tour.json] [--changes file] [--out file] [--allow-missing]
import { readFileSync, writeFileSync, mkdirSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";

const AUTO_SKIP = new Set(["lockfile", "generated"]);

/** Check a tour against the changes. Returns problems the agent must fix, and files auto-skipped. */
export function validate(tour, changes) {
  const errors = [];
  if (!tour || typeof tour !== "object") return { errors: ["tour is not a JSON object"], autoSkipped: [] };
  if (!tour.title || typeof tour.title !== "string") errors.push('missing "title"');
  if (!Array.isArray(tour.chapters) || !tour.chapters.length) errors.push('"chapters" must be a non-empty array');
  const byPath = new Map(changes.files.map((f) => [f.path, f]));
  const covered = new Set();
  (tour.chapters ?? []).forEach((ch, i) => {
    const where = `chapters[${i}]${ch?.title ? ` ("${ch.title}")` : ""}`;
    if (!ch?.title) errors.push(`${where}: missing "title"`);
    if (!ch?.narrative) errors.push(`${where}: missing "narrative"`);
    for (const ref of ch?.files ?? []) {
      const path = typeof ref === "string" ? ref : ref?.path;
      const f = byPath.get(path);
      if (!f) {
        errors.push(`${where}: "${path}" is not in the change set`);
        continue;
      }
      if (typeof ref === "object" && Array.isArray(ref.hunks))
        for (const h of ref.hunks) if (!Number.isInteger(h) || h < 0 || h >= f.hunks.length) errors.push(`${where}: "${path}" has no hunk ${h} (it has ${f.hunks.length})`);
      covered.add(path);
    }
  });
  for (const s of tour.skipped ?? []) {
    const path = typeof s === "string" ? s : s?.path;
    if (!byPath.has(path)) errors.push(`skipped: "${path}" is not in the change set`);
    else covered.add(path);
  }
  const autoSkipped = [];
  for (const f of changes.files) {
    if (covered.has(f.path)) continue;
    if (AUTO_SKIP.has(f.kind)) autoSkipped.push({ path: f.path, reason: `${f.kind} file` });
    else errors.push(`"${f.path}" is not covered by any chapter or listed in "skipped"`);
  }
  return { errors, autoSkipped };
}

/** JSON safe to embed inside <script>: no "</script>" or "<!--" can survive. */
const jsonForScript = (v) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A deliberately small Markdown subset: paragraphs, lists, `code`, **bold**, *em*, [links](https://...). */
export function md(text) {
  const inline = (s) =>
    esc(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" rel="noopener" target="_blank">$1</a>');
  const out = [];
  for (const block of String(text ?? "").trim().split(/\n\s*\n/)) {
    const lines = block.split("\n");
    if (lines.every((l) => /^\s*[-*] /.test(l))) out.push(`<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*] /, ""))}</li>`).join("")}</ul>`);
    else if (lines.every((l) => /^\s*\d+\. /.test(l))) out.push(`<ol>${lines.map((l) => `<li>${inline(l.replace(/^\s*\d+\. /, ""))}</li>`).join("")}</ol>`);
    else out.push(`<p>${lines.map(inline).join("<br>")}</p>`);
  }
  return out.join("");
}

function renderHunk(h, idx, path) {
  let o = h.oldStart, n = h.newStart;
  const rows = h.lines.map((l) => {
    const t = l[0];
    if (t === "\\") return `<tr class="meta"><td></td><td></td><td>${esc(l)}</td></tr>`;
    const cls = t === "+" ? "add" : t === "-" ? "del" : "ctx";
    const a = t === "+" ? "" : o++, b = t === "-" ? "" : n++;
    return `<tr class="${cls}"><td class="ln">${a}</td><td class="ln">${b}</td><td class="code"><span class="sig">${t === " " ? " " : t}</span>${esc(l.slice(1))}</td></tr>`;
  });
  return `<div class="hunk" id="${esc(path)}::${idx}"><div class="hh">@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@ <span>${esc(h.header)}</span></div><table>${rows.join("")}</table></div>`;
}

function renderFile(f, ref, risks) {
  const hunks = Array.isArray(ref?.hunks) ? ref.hunks : f.hunks.map((_, i) => i);
  const partial = hunks.length < f.hunks.length;
  const fileRisks = risks.filter((r) => r.path === f.path);
  const status = f.status === "renamed" ? `renamed from ${esc(f.oldPath)}` : f.status;
  return `<details class="file" open data-path="${esc(f.path)}">
  <summary><span class="path">${esc(f.path)}</span><span class="badge ${esc(f.status)}">${status}</span><span class="badge kind">${esc(f.kind)}</span><span class="churn"><b class="plus">+${f.added}</b> <b class="minus">-${f.removed}</b></span>${partial ? `<span class="badge">hunks ${hunks.map((h) => h + 1).join(", ")} of ${f.hunks.length}</span>` : ""}</summary>
  ${ref?.note ? `<div class="note">${md(ref.note)}</div>` : ""}
  ${fileRisks.map((r) => `<div class="risk ${r.level}">⚑ ${esc(r.message)}</div>`).join("")}
  ${f.binary ? '<div class="note">Binary file.</div>' : hunks.map((i) => renderHunk(f.hunks[i], i, f.path)).join("")}
  <textarea class="comment" data-path="${esc(f.path)}" placeholder="Your notes on ${esc(f.path)} (saved locally, copied with “Copy review notes”)"></textarea>
</details>`;
}

export function render(tour, changes, autoSkipped = []) {
  const byPath = new Map(changes.files.map((f) => [f.path, f]));
  const skipped = [...(tour.skipped ?? []).map((s) => (typeof s === "string" ? { path: s, reason: "" } : s)), ...autoSkipped];
  const chapters = tour.chapters.map((ch, i) => {
    const files = (ch.files ?? []).map((ref) => {
      const path = typeof ref === "string" ? ref : ref.path;
      return renderFile(byPath.get(path), typeof ref === "string" ? null : ref, changes.risks);
    });
    const qs = (ch.questions ?? []).length ? `<div class="questions"><h4>Questions for the author</h4><ul>${ch.questions.map((q) => `<li>${md(q).replace(/^<p>|<\/p>$/g, "")}</li>`).join("")}</ul></div>` : "";
    return `<section class="chapter" id="ch${i + 1}" data-index="${i}">
  <header><span class="num">${i + 1}</span><h2>${esc(ch.title)}</h2><label class="mark"><input type="checkbox" data-ch="${i}"> reviewed</label></header>
  <div class="narrative">${md(ch.narrative)}</div>${qs}
  ${files.join("\n")}
</section>`;
  });
  const risks = changes.risks.length
    ? `<ul class="risks">${changes.risks.map((r) => `<li class="${r.level}"><span class="lvl">${r.level}</span>${r.path ? `<code>${esc(r.path)}</code> ` : ""}${esc(r.message)}</li>`).join("")}</ul>`
    : `<p class="muted">No automatic risk signals.</p>`;
  const nav = tour.chapters.map((ch, i) => `<a href="#ch${i + 1}" data-nav="${i}"><span class="tick"></span>${i + 1}. ${esc(ch.title)}</a>`).join("");
  const key = `review-tour:${changes.repo}:${changes.branch}:${changes.head}`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(tour.title)} · review tour</title>
<style>${CSS}</style></head>
<body>
<aside>
  <div class="brand">review-tour</div>
  <div class="progress"><div class="bar"><i id="bar"></i></div><span id="pct">0 of ${tour.chapters.length}</span></div>
  <nav>${nav}</nav>
  <button id="copy">Copy review notes</button>
  <div class="keys"><kbd>j</kbd>/<kbd>k</kbd> next/previous chapter · <kbd>x</kbd> mark reviewed</div>
</aside>
<main>
  <section class="intro">
    <div class="meta">${esc(changes.repo)} · <code>${esc(changes.branch)}</code> → <code>${esc(changes.base.ref)}</code> · ${changes.stats.files} files · <b class="plus">+${changes.stats.added}</b> <b class="minus">-${changes.stats.removed}</b> · ${changes.commits.length} commit${changes.commits.length === 1 ? "" : "s"}</div>
    <h1>${esc(tour.title)}</h1>
    <div class="summary">${md(tour.summary)}</div>
    ${(tour.reviewFocus ?? []).length ? `<div class="focus"><h3>Where to look hardest</h3>${md(tour.reviewFocus.map((x) => `- ${x}`).join("\n"))}</div>` : ""}
    <h3>Risk signals <span class="muted">(found automatically)</span></h3>${risks}
    ${changes.commits.length ? `<details class="commits"><summary>${changes.commits.length} commit${changes.commits.length === 1 ? "" : "s"}</summary><ul>${changes.commits.map((c) => `<li><code>${esc(c.sha)}</code> ${esc(c.subject)}</li>`).join("")}</ul></details>` : ""}
  </section>
  ${chapters.join("\n")}
  ${skipped.length ? `<section class="skipped"><h3>Not in the tour</h3><ul>${skipped.map((s) => `<li><code>${esc(s.path)}</code> ${esc(s.reason)}</li>`).join("")}</ul></section>` : ""}
  <footer>Generated by <a href="https://github.com/velutinous/review-tour">review-tour</a> at ${esc(changes.generatedAt)} for <code>${esc(changes.head)}</code>. Every changed file is in a chapter or listed above.</footer>
</main>
<script>const KEY=${jsonForScript(key)};const TITLE=${jsonForScript(tour.title)};${JS}</script>
</body></html>`;
}

const CSS = `
:root{--bg:#fbfbfa;--fg:#1f2328;--muted:#656d76;--card:#fff;--line:#d8dee4;--add:#e6ffec;--addl:#1a7f37;--del:#ffebe9;--dell:#cf222e;--accent:#6639ba;--code:#f6f8fa;--hi:#fff8c5}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--fg:#e6edf3;--muted:#8d96a0;--card:#151b23;--line:#30363d;--add:#12261e;--addl:#3fb950;--del:#2d1214;--dell:#f85149;--accent:#b083f0;--code:#1f2630;--hi:#3a3000}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;display:grid;grid-template-columns:290px 1fr}
aside{position:sticky;top:0;height:100vh;overflow:auto;padding:22px 18px;border-right:1px solid var(--line);display:flex;flex-direction:column;gap:14px}
.brand{font-weight:800;letter-spacing:.02em;color:var(--accent)}
nav{display:flex;flex-direction:column;gap:2px}nav a{color:var(--fg);text-decoration:none;padding:6px 8px;border-radius:6px;font-size:14px;display:flex;gap:8px;align-items:baseline}
nav a:hover,nav a.active{background:var(--code)}nav a.done{color:var(--muted)}.tick{width:10px;flex:none}nav a.done .tick::before{content:"✓";color:var(--addl)}
.progress{display:flex;align-items:center;gap:10px;font-size:13px;color:var(--muted)}.bar{flex:1;height:6px;background:var(--line);border-radius:3px;overflow:hidden}.bar i{display:block;height:100%;width:0;background:var(--accent);transition:width .2s}
button{background:var(--accent);color:#fff;border:0;border-radius:8px;padding:9px 12px;font-weight:600;cursor:pointer}button:active{transform:translateY(1px)}
.keys{font-size:12px;color:var(--muted)}kbd{border:1px solid var(--line);border-radius:4px;padding:0 4px;font-size:11px}
main{padding:34px clamp(18px,4vw,56px) 80px;max-width:1100px;min-width:0}
h1{font-size:30px;line-height:1.2;margin:.2em 0 .4em}h2{margin:0;font-size:21px}h3{margin:1.6em 0 .5em;font-size:16px}h4{margin:.8em 0 .3em;font-size:14px}
.meta{color:var(--muted);font-size:13px}.muted{color:var(--muted);font-weight:400}
code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--code);padding:1px 5px;border-radius:4px}
.plus{color:var(--addl)}.minus{color:var(--dell)}
.focus{background:var(--hi);border-radius:10px;padding:2px 16px;margin-top:16px}
.risks{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:6px}.risks li{padding:8px 12px;border-radius:8px;background:var(--card);border:1px solid var(--line)}
.lvl{display:inline-block;min-width:62px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em}.high .lvl{color:var(--dell)}.medium .lvl{color:#bf8700}.low .lvl{color:var(--muted)}
.chapter{margin-top:46px;scroll-margin-top:16px}.chapter header{display:flex;align-items:center;gap:12px;border-bottom:2px solid var(--line);padding-bottom:10px}
.num{background:var(--accent);color:#fff;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font-weight:700;flex:none}
.mark{margin-left:auto;font-size:13px;color:var(--muted);display:flex;gap:6px;align-items:center;cursor:pointer;white-space:nowrap}
.narrative{font-size:16px}.questions{border-left:3px solid var(--accent);padding:0 14px;margin:14px 0}
.file{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:16px 0;overflow:hidden}
.file summary{cursor:pointer;padding:10px 14px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;border-bottom:1px solid var(--line);font-size:13px}
.path{font:600 13px ui-monospace,Menlo,monospace;word-break:break-all}.badge{font-size:11px;padding:1px 7px;border-radius:10px;background:var(--code);color:var(--muted)}
.badge.added{color:var(--addl)}.badge.deleted{color:var(--dell)}.churn{margin-left:auto;font-size:12px}
.note{padding:8px 14px;background:var(--hi);font-size:14px}.note p{margin:.2em 0}
.risk{padding:6px 14px;font-size:13px;border-bottom:1px solid var(--line)}.risk.high{color:var(--dell)}.risk.medium{color:#bf8700}
.hunk{overflow-x:auto}.hh{font:12px ui-monospace,Menlo,monospace;color:var(--muted);background:var(--code);padding:4px 14px}
table{border-collapse:collapse;width:100%;font:12.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
td{padding:0 8px;white-space:pre;vertical-align:top}.ln{width:1%;color:var(--muted);text-align:right;user-select:none;opacity:.7}
tr.add{background:var(--add)}tr.del{background:var(--del)}.sig{user-select:none;display:inline-block;width:14px;color:var(--muted)}tr.meta td{color:var(--muted)}
.comment{display:block;width:calc(100% - 28px);margin:10px 14px 14px;min-height:38px;resize:vertical;font:13px/1.5 inherit;background:var(--bg);color:var(--fg);border:1px dashed var(--line);border-radius:8px;padding:8px}
.comment:focus{outline:2px solid var(--accent);border-style:solid}
.skipped,footer{margin-top:50px;color:var(--muted);font-size:13px}footer a{color:var(--accent)}
@media (max-width:860px){body{display:block}aside{position:static;height:auto;border-right:0;border-bottom:1px solid var(--line)}}
@media print{aside,.comment,button{display:none}body{display:block}.file{break-inside:avoid}}
`;

const JS = `
const state=JSON.parse(localStorage.getItem(KEY)||'{"done":{},"notes":{}}');
const save=()=>localStorage.setItem(KEY,JSON.stringify(state));
const boxes=[...document.querySelectorAll('input[data-ch]')];
const links=[...document.querySelectorAll('nav a')];
function paint(){let n=0;boxes.forEach(b=>{const d=!!state.done[b.dataset.ch];b.checked=d;links[b.dataset.ch].classList.toggle('done',d);if(d)n++});
document.getElementById('bar').style.width=(100*n/boxes.length)+'%';document.getElementById('pct').textContent=n+' of '+boxes.length}
boxes.forEach(b=>b.addEventListener('change',()=>{state.done[b.dataset.ch]=b.checked;save();paint()}));
document.querySelectorAll('textarea.comment').forEach(t=>{t.value=state.notes[t.dataset.path]||'';t.addEventListener('input',()=>{state.notes[t.dataset.path]=t.value;save()})});
const chapters=[...document.querySelectorAll('.chapter')];
const current=()=>{let i=0;chapters.forEach((c,j)=>{if(c.getBoundingClientRect().top<120)i=j});return i};
const obs=()=>{const i=current();links.forEach((a,j)=>a.classList.toggle('active',j===i))};document.addEventListener('scroll',obs,{passive:true});obs();
document.addEventListener('keydown',e=>{if(/TEXTAREA|INPUT/.test(e.target.tagName)||e.metaKey||e.ctrlKey)return;const i=current();
if(e.key==='j')chapters[Math.min(i+1,chapters.length-1)].scrollIntoView();if(e.key==='k')chapters[Math.max(i-1,0)].scrollIntoView();
if(e.key==='x'){state.done[i]=!state.done[i];save();paint()}});
document.getElementById('copy').addEventListener('click',async e=>{const notes=Object.entries(state.notes).filter(([,v])=>v.trim());
const text='## Review: '+TITLE+'\\n\\n'+(notes.length?notes.map(([p,v])=>'**'+p+'**\\n'+v.trim()).join('\\n\\n'):'_No notes yet._')+'\\n';
try{await navigator.clipboard.writeText(text);e.target.textContent='Copied ✓'}catch{prompt('Copy your notes:',text)}setTimeout(()=>e.target.textContent='Copy review notes',1500)});
paint();
`;

function main(argv) {
  let tourPath = ".review-tour/tour.json", changesPath = ".review-tour/changes.json", out = ".review-tour/review-tour.html", allowMissing = false;
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--changes") changesPath = argv[++i];
    else if (argv[i] === "--out") out = argv[++i];
    else if (argv[i] === "--allow-missing") allowMissing = true;
    else if (argv[i] === "-h" || argv[i] === "--help") { process.stdout.write("Usage: render.mjs [tour.json] [--changes file] [--out file] [--allow-missing]\n"); return 0; }
    else pos.push(argv[i]);
  }
  if (pos[0]) tourPath = pos[0];
  const read = (p, what) => {
    try { return JSON.parse(readFileSync(resolve(p), "utf8")); } catch (e) { throw new Error(`cannot read ${what} ${p}: ${e.message}`); }
  };
  const changes = read(changesPath, "changes");
  const tour = read(tourPath, "tour");
  const { errors, autoSkipped } = validate(tour, changes);
  const blocking = allowMissing ? errors.filter((e) => !e.includes("is not covered")) : errors;
  if (blocking.length) {
    process.stderr.write(`Tour is incomplete or invalid (${blocking.length} problem${blocking.length > 1 ? "s" : ""}):\n${blocking.map((e) => `  - ${e}`).join("\n")}\nFix ${tourPath} and run again.\n`);
    return 1;
  }
  const html = render(tour, changes, autoSkipped);
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(resolve(out), html);
  process.stdout.write(`Wrote ${resolve(out)} (${tour.chapters.length} chapters, ${changes.files.length} files${autoSkipped.length ? `, ${autoSkipped.length} auto-skipped` : ""})\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try { process.exit(main(process.argv.slice(2))); } catch (e) { process.stderr.write(`render: ${e.message}\n`); process.exit(2); }
}

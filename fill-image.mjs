// fill-image — paced Torob IMAGE research for asanway.com no-image catalog (t1217a)
// Reads master-img-*.jsonl, searches api.torob.com, CONSERVATIVE token matching (cov>=0.75),
// extracts candidate product image URL, appends results-img/fill-img-*.jsonl. Self-chains.
// Separate namespace from price fill.mjs: masters master-img-*, results in results-img/.
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const DEADLINE = Date.now() + 5.4 * 3600 * 1000;
const LIMIT = Number(process.env.ASW_LIMIT || 0);
const VERBOSE = Number(process.env.ASW_VERBOSE || 0);
const SHARD = process.env.ASW_SHARD != null ? String(process.env.ASW_SHARD) : "";
const LIST = process.env.ASW_LIST != null ? String(process.env.ASW_LIST) : "";
const NSHARDS = Number(process.env.ASW_SHARDS || 5);
const GAP_MIN = 1900, GAP_JITTER = 900;
const COV_MIN = 0.75; // stricter than price fill: wrong image on product page is worse than placeholder
const CHECKPOINT_EVERY = 100;

const MODELS = new Set([
  "پراید", "سمند", "پژو", "پیکان", "206", "405", "207", "205", "407", "پارس", "روآ", "روا",
  "کوییک", "تیبا", "دنا", "رانا", "شاهین", "ساینا", "کپرا", "کاپرا", "برلیانس", "mvm",
  "هیوندای", "تویوتا", "کامری", "کرولا", "لندکروزر", "پرادو", "نیسان", "زامیاد", "مازدا", "mazda",
  "بنز", "بیوک", "شیوروله", "شیورو", "آوانته", "اسپکت", "اکسیا", "زانتیا",
  "وانت", "کادیلاک", "فورد", "رنو", "لوگان", "مگان", "ساندرو", "داستر",
  "جک", "s5", "j5", "s3", "چری", "اریزو", "تیگو", "لکسوس", "کیا", "اسپورتیج",
  "سوزوکی", "میتسوبیشی", "هوندا", "اودی", "فولکس", "ب ام و", "بی ام و", "gonow",
  "فیات", "سیات", "چانگان", "جاس", "دوو", "quick", "آریسان", "کارا", "وگا", "هاف", "شانگ", "l90",
  "آریون", "آریو", "h230", "h330", "h320", "h530", "cs35", "cs75", "فیدیلیتی", "کاپرا",
  "hilux", "فورتینر", "fortuner", "rav4", "لیفان", "lifan", "x60", "x50", "620", "820",
  "ایسوزو", "isuzu", "جیاک", "سبا", "گالوپر", "پاژن", "پاژرو", "pajero", "دیماکس", "dmax",
  "موسو", "musso", "کوراندو", "korando", "اکتیون",
]);
const REPO = process.env.GITHUB_REPOSITORY || "";
const TOKEN = process.env.GITHUB_TOKEN || "";
const RUNID = process.env.GITHUB_RUN_ID || "local";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gap = () => GAP_MIN + Math.floor(Math.random() * GAP_JITTER);

// ---------- load masters (image namespace only) ----------
let items = [];
for (const f of fs.readdirSync(".").filter((f) => /^master-img-\d+\.jsonl$/.test(f)).sort()) {
  for (const line of fs.readFileSync(f, "utf8").split("\n")) {
    const s = line.trim();
    if (!s) continue;
    try { items.push(Object.assign({ src: f }, JSON.parse(s))); } catch (e) { console.log("master parse skip:", String(e).slice(0, 60)); }
  }
}

// ---------- done set ----------
fs.mkdirSync("results-img", { recursive: true });
const done = new Set();
for (const f of fs.readdirSync("results-img").filter((f) => /^fill-img-.*\.jsonl$/.test(f))) {
  for (const line of fs.readFileSync(path.join("results-img", f), "utf8").split("\n")) {
    const s = line.trim();
    if (!s) continue;
    try { const j = JSON.parse(s); if (j.id !== undefined && j.why !== "challenge-abort") done.add(j.id); } catch (e) {}
  }
}
const todoAll = items.filter((x) => !done.has(x.id));
let todo = todoAll;
if (SHARD !== "") {
  const shardOf = (s) => {
    let a = 0;
    for (const ch of String(s)) a = (a * 131 + ch.codePointAt(0)) % 1000000007;
    return a % NSHARDS;
  };
  todo = todoAll.filter((x) => shardOf(x.id) === Number(SHARD));
}
if (LIST) todo = todo.filter((x) => x.src === LIST);
console.log(`master=${items.length} done=${done.size} todoAll=${todoAll.length} shard=${SHARD === "" ? "none" : SHARD + "/" + NSHARDS} list=${LIST || "all"} todo=${todo.length}`);
if (!todo.length) { console.log("ALL DONE — nothing to do"); process.exit(0); }

// ---------- normalization + matching (same core as price fill) ----------
const FA_DIG = { "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9" };
const STOP = new Set([
  "مناسب", "برای", "مدل", "اصل", "اصلی", "برند", "شرکتی", "درجه", "تولید", "ایران",
  "ساخت", "با", "و", "در", "از", "به", "بسته", "عددی", "گارانتی", "فروش", "سایت",
  "انبار", "قطعه", "کد", "نوع", "شامل", "همراه", "دارای", "خودرو", "یك", "یک",
]);
function norm(s) {
  let t = String(s || "");
  t = t.replace(/[۰-۹]/g, (d) => FA_DIG[d]).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632));
  t = t.toLowerCase()
    .replace(/[يﻯﻰﻲی]/g, "ی").replace(/[كﻙﻚک]/g, "ک").replace(/[ةۀ]/g, "ه")
    .replace(/[أإآ]/g, "ا").replace(/[ؤ]/g, "و").replace(/[ئ]/g, "ی")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[^ \p{L}\p{N}]/gu, " ");
  return t.split(/\s+/).filter((w) => w && !STOP.has(w));
}
function matchScore(ourTok, torobTok) {
  if (!ourTok.length || !torobTok.length) return 0;
  const bs = new Set(torobTok);
  let hit = 0;
  for (const t of ourTok) if (bs.has(t)) hit++;
  const cov = hit / ourTok.length;
  const oursM = ourTok.filter((t) => MODELS.has(t));
  const torM = torobTok.filter((t) => MODELS.has(t));
  if (oursM.length) {
    const overlapM = oursM.filter((m) => torM.includes(m));
    if (!overlapM.length && torM.length) return 0;
  }
  return hit >= 2 ? cov : 0;
}

// pick a usable torob image URL from the result item (SHAPE-verified fields: image_url, media_urls[].url)
function pickImg(x) {
  const cands = [];
  let u = String(x.image_url || "").trim();
  if (u) cands.push(u);
  for (const m of (Array.isArray(x.media_urls) ? x.media_urls : [])) {
    const v = String(m && m.url || "").trim();
    if (v) cands.push(v);
  }
  for (const k of ["image", "image1", "image2"]) {
    const v = String(x[k] || "").trim();
    if (v) cands.push(v);
  }
  for (const c of cands) {
    let t = c;
    if (!/^https?:\/\//.test(t)) t = "https:" + (t.startsWith("/") ? t : "/" + t);
    if (/torob\.com/.test(t)) return t;
  }
  return "";
}

// ---------- torob search ----------
async function search(q) {
  const url = `https://api.torob.com/v4/base-product/search/?q=${encodeURIComponent(q)}&size=10`;
  const t0 = Date.now();
  const res = await fetch(url, { headers: { accept: "application/json", "user-agent": UA, referer: "https://torob.com/" } });
  const text = await res.text();
  return { status: res.status, ms: Date.now() - t0, text };
}

// ---------- output ----------
const OUT = `results-img/fill-img-${RUNID}.jsonl`;
let processed = 0, matched = 0, nores = 0, nomatch = 0, noimg = 0, challenges = 0;
let shapeDumped = false;

async function commit() {
  const cfg = () => {
    try {
      execSync(`git config user.name "asw-bot" && git config user.email "actions@asanway.com"`, { stdio: "ignore", shell: "/bin/bash" });
    } catch (e) {}
  };
  cfg();
  for (let tries = 0; tries < 3; tries++) {
    try {
      execSync("git pull --rebase --autostash", { stdio: "ignore" });
      execSync("git add results-img");
      try { execSync(`git commit -m "fill-img ${RUNID}: n=${processed} m=${matched}" --no-verify`, { stdio: "ignore" }); } catch (e) {}
      execSync("git push", { stdio: "pipe" });
      console.log(`CHECKPOINT push n=${processed} m=${matched}`);
      return;
    } catch (e) {
      console.log(`commit try ${tries + 1} conflicted — rebasing and retrying`);
      try { execSync("git pull --rebase --autostash", { stdio: "ignore" }); } catch (e2) {}
      await sleep(3000);
    }
  }
  console.log("commit FAIL after retries — results kept on disk, may be lost for this run");
}

async function dispatchNext() {
  if (!REPO || !TOKEN) { console.log("no dispatch env"); return; }
  if (processed === 0) { console.log("PROGRESS GUARD: 0 processed this run — chain stops"); return; }
  const inputs = { shard: SHARD || "" };
  if (LIST) inputs.list = LIST; // keep targeted chains targeted (t1217a lesson)
  const body = { ref: "main", inputs };
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/fill-image.yml/dispatches`, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "asw-fill-img" },
      body: JSON.stringify(body),
    });
    console.log("self-dispatch:", r.status);
  } catch (e) { console.log("dispatch fail:", String(e).slice(0, 100)); }
}

// ---------- main loop ----------
let consec490 = 0;
let lastStatusLog = 0;
for (const item of todo) {
  if (Date.now() > DEADLINE) { console.log("TIME BUDGET reached"); break; }
  if (LIMIT && processed >= LIMIT) { console.log(`LIMIT ${LIMIT} reached — test stop`); break; }
  let rec = null;
  let ok = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    let r;
    try { r = await search(item.name); } catch (e) { console.log(`FETCH-ERR ${item.id.slice(0, 24)}: ${String(e).slice(0, 80)}`); await sleep(5000); continue; }
    if (VERBOSE && processed < VERBOSE) console.log(`V ${processed} [${r.status} ${r.ms}ms] ${item.name.slice(0, 40)}`);
    if (r.status === 490) {
      challenges++;
      consec490++;
      console.log(`490 challenge (consec ${consec490}) — brief cooldown`);
      if (consec490 === 1) await sleep(60000);
      else break;
      continue;
    }
    consec490 = 0;
    if (r.status !== 200) { await sleep(8000); continue; }
    let d = null;
    try { d = JSON.parse(r.text); } catch (e) { console.log("bad JSON from torob"); await sleep(3000); continue; }
    if (!shapeDumped) {
      shapeDumped = true;
      const s0 = (d.results || [])[0] || {};
      console.log("SHAPE keys:", Object.keys(s0).join(","));
      console.log("SHAPE sample:", JSON.stringify(s0, null, 1).slice(0, 2200));
    }
    const results = d.results || [];
    let best = null, bestScore = 0;
    const ourTok = norm(item.name);
    for (const x of results) {
      const tn = x.name1 || x.name2 || "";
      const sc = matchScore(ourTok, norm(tn));
      if (sc > bestScore) { bestScore = sc; best = x; }
    }
    const img = best ? pickImg(best) : "";
    if (!results.length) { rec = { id: item.id, ok: false, why: "no-results", name: item.name }; nores++; }
    else if (!best || bestScore < COV_MIN) {
      rec = { id: item.id, ok: false, why: "no-match", name: item.name, tn: best ? best.name1 : "", cov: Number(bestScore.toFixed(2)) };
      nomatch++;
    } else if (!img) {
      rec = { id: item.id, ok: false, why: "no-img", name: item.name, tn: best.name1, cov: Number(bestScore.toFixed(2)) };
      noimg++;
    } else {
      rec = { id: item.id, ok: true, name: item.name, tn: best.name1, cov: Number(bestScore.toFixed(2)), img: img,
              shop: best.shop_text || "", url: best.more_info_url || "" };
      matched++;
    }
    ok = true;
    break;
  }
  if (!ok && !rec) rec = { id: item.id, ok: false, why: "challenge-abort", name: item.name };
  fs.appendFileSync(OUT, JSON.stringify(rec, Object.keys(rec), 0).replace(/\n/g, " ") + "\n");
  processed++;
  if (Date.now() - lastStatusLog > 120000) {
    lastStatusLog = Date.now();
    console.log(`n=${processed} ok=${matched} nores=${nores} nomatch=${nomatch} noimg=${noimg} ch=${challenges} elapsed=${Math.round((Date.now() - (DEADLINE - 5.4 * 3600 * 1000)) / 1000)}s`);
  }
  if (processed % CHECKPOINT_EVERY === 0) await commit();
  if (consec490 >= 2) { console.log("IP FLAGGED — ending run, self-dispatch rotates IP"); break; }
  await sleep(gap());
}

if (LIMIT) {
  console.log("TEST MODE — skip self-dispatch");
  await commit();
  process.exit(0);
}

console.log(`FINAL n=${processed} ok=${matched} nores=${nores} nomatch=${nomatch} noimg=${noimg} challenges=${challenges}`);
await commit();
await dispatchNext();

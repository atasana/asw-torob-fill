// asw-torob-fill probe — reachability + raw response shape test
// Paced like torob-mcp does (2.2s gap); reports 490 challenges honestly.
import fs from "node:fs";

const QUERIES = [
  "خار میل کاپوت سمند سورن",
  "شمع پریید پژو 405",
  "لنت جلو کوییک",
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function search(q) {
  const url = `https://api.torob.com/v4/base-product/search/?q=${encodeURIComponent(q)}&size=10`;
  const t0 = Date.now();
  const res = await fetch(url, {
    headers: {
      accept: "application/json",
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      referer: "https://torob.com/",
    },
  });
  const ms = Date.now() - t0;
  const text = await res.text();
  return { status: res.status, ms, text: text.slice(0, 3000) };
}

let full = null;
for (const q of QUERIES) {
  const r = await search(q);
  console.log(`\n=== ${q} -> HTTP ${r.status} in ${r.ms}ms, body ${r.text.length}B (truncated)`);
  if (r.status === 200) {
    try {
      const d = JSON.parse(r.text);
      console.log("JSON OK, top keys:", Object.keys(d).join(","));
      if (!full) full = d;
    } catch (e) {
      console.log("NOT JSON:", r.text.slice(0, 200));
    }
  } else {
    console.log("body head:", r.text.slice(0, 300).replace(/\n/g, " "));
  }
  await sleep(2200);
}

if (full) {
  const results = full.results || full.products || [];
  console.log(`\n=== SHAPE: results length ${results.length}`);
  if (results.length) {
    console.log("FULL FIRST RESULT:");
    console.log(JSON.stringify(results[0], null, 1));
  }
  fs.writeFileSync("probe-shape.json", JSON.stringify(full, null, 1));
  console.log("saved probe-shape.json");
} else {
  console.log("\nNO 200 RESPONSE — Torob unreachable from this runner");
  process.exit(1);
}

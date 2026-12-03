// node test/run.js   — exercises the engine that ships inside index.html
const assert = require("assert"), path = require("path");
const load = require("./engine");
const E = load(), V1 = load(path.join(__dirname, "original-v1.html"));
const { price, parRate, capRate, moves, clean, ltvOf, dscrOf, LADDER, LIMITS } = E;

let passed = 0; const failed = [];
const test = (name, fn) => { try { fn(); passed++; } catch (err) { failed.push(name + "\n    " + String(err.message).split("\n")[0]); } };
const base = () => ({ value: 650000, loan: 487500, fico: 712, rent: 4600, tia: 825, purpose: "CO", prop: "sfr", ppp: 3, lock: 30, io: false, str: false, waive: false, comptype: "LPC", comp: 1.5, shift: 0, rate: 7.875 });
const P = (over, rate) => { const s = clean({ ...base(), ...over }); return price(s, rate ?? s.rate); };
const is3 = n => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6;

// seeded random so a failure can be reproduced
let seed = 20261129; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const pick = a => a[Math.floor(rnd() * a.length)];
const randomScenario = () => {
  const value = 100000 + Math.floor(rnd() * 4000) * 1000;
  return clean({ value, loan: Math.round(value * (0.3 + rnd() * 0.6) / 500) * 500, fico: 600 + Math.floor(rnd() * 250),
    rent: Math.floor(rnd() * 200) * 50, tia: Math.floor(rnd() * 80) * 25, purpose: pick(["P", "RT", "CO"]), prop: pick(["sfr", "condo", "nwc", "multi"]),
    ppp: pick([0, 1, 2, 3, 4, 5]), lock: pick([30, 45, 60]), io: rnd() < .3, str: rnd() < .3, waive: rnd() < .3,
    comptype: pick(["LPC", "BPC"]), comp: pick([0, .5, 1, 1.5, 2, 2.75]), shift: pick([0, 0, 12.5, -25, 50, -100, 200]), rate: pick(LADDER)[0] });
};

/* ---- known answer ---- */
test("default scenario prices to the hand-worked answer", () => {
  const e = P({});
  assert.strictEqual(e.ok, true);
  assert.strictEqual(e.ltv, 75);
  assert.strictEqual(e.base, 102);
  assert.strictEqual(e.llpa, -1.875);          // grid -1.000, DSCR -0.250, cash-out -0.875, PPP +0.250
  assert.strictEqual(e.net, 100.125);
  assert.strictEqual(e.final, 98.625);
  assert.strictEqual(e.cash, -6703.125);
  assert.strictEqual(parRate(clean(base())).rate, 8.5);
});

/* ---- agreement with the first version wherever no rounding edge is involved ---- */
test("matches version 1 on 4,000 ordinary scenarios", () => {
  let compared = 0;
  for (let i = 0; i < 4000; i++) {
    const s = randomScenario(), a = price(s, s.rate), b = V1.price(s, s.rate);
    assert.strictEqual(a.ok, b.ok, JSON.stringify(s));
    if (!a.ok) continue;
    const raw = s.rent / a.pitia;
    if ([.75, 1, 1.15, 1.25].some(t => Math.abs(raw - t) < .002)) continue;   // DSCR is cut off at three decimals now
    assert.ok(Math.abs(a.final - b.final) < 1e-9, `final ${a.final} vs ${b.final} ${JSON.stringify(s)}`);
    assert.ok(Math.abs(a.cash - b.cash) < 1e-6);
    compared++;
  }
  assert.ok(compared > 1000, "too few eligible scenarios compared: " + compared);
});

/* ---- invariants ---- */
test("every priced scenario adds up, on three decimals", () => {
  for (let i = 0; i < 4000; i++) {
    const s = randomScenario();
    for (const [r] of LADDER) {
      const e = price(s, r);
      if (!e.ok) { assert.ok(e.why.length > 10); continue; }
      const sum = e.lines.reduce((a, x) => a + x[2], 0);
      assert.ok(Math.abs(e.llpa - sum) < 1e-9);
      assert.ok(Math.abs(e.net - (e.base + e.llpa)) < 1e-9);
      assert.ok(e.capped <= e.cap && e.lost >= 0 && Math.abs(e.net - e.capped - e.lost) < 1e-9);
      assert.ok(Math.abs(e.final - (e.capped - e.comp)) < 1e-9);
      [e.base, e.llpa, e.net, e.capped, e.lost, e.final, e.points].forEach(n => assert.ok(Number.isFinite(n) && is3(n), "not 3dp: " + n));
      assert.ok(Math.abs(e.cash - (e.final - 100) / 100 * s.loan) < 1e-6);
      assert.ok(e.ltv > 0 && e.ltv <= 80 && e.dscr >= 0 && e.pitia > 0);
    }
  }
});

test("garbage in never throws and never prices", () => {
  const junk = [undefined, null, "", "abc", NaN, Infinity, -Infinity, -1, 0, "1e999", {}, [], true, 1e15];
  for (const k of ["value", "loan", "fico", "rent", "tia", "comp", "shift", "purpose", "prop", "ppp", "lock", "comptype", "rate"]) {
    for (const j of junk) {
      const s = clean({ ...base(), [k]: j }), e = price(s, s.rate);
      ["pi", "pitia", "dscr"].forEach(f => assert.ok(Number.isFinite(e[f]), `${k}=${String(j)} gave ${f}=${e[f]}`));
      assert.ok(e.ltv === null || Number.isFinite(e.ltv));
      if (e.ok) assert.ok(Number.isFinite(e.final) && Number.isFinite(e.cash), `${k}=${String(j)}`);
      else assert.ok(e.why);
      parRate(s); if (e.ok) moves(s, e);
    }
  }
  assert.strictEqual(price(clean({}), 7).ok, false);
});

/* ---- eligibility edges ---- */
test("loan amount limits", () => {
  assert.strictEqual(P({ value: 200000, loan: 99999 }).ok, false);
  assert.strictEqual(P({ value: 200000, loan: 100000 }).ok, true);
  assert.strictEqual(P({ value: 5000000, loan: 3000000 }).ok, true);
  assert.strictEqual(P({ value: 5000000, loan: 3000001 }).ok, false);
});
test("loan size buckets", () => {
  const adj = loan => P({ value: 10000000, loan, purpose: "P" }).lines.find(l => l[0] === "Loan amount")[2];
  assert.deepStrictEqual([100000, 149999, 150000, 249999, 250000, 1500000, 1500001, 2000000, 2000001, 3000000].map(adj), [-1, -1, -.5, -.5, 0, 0, -.25, -.25, -.5, -.5]);
});
test("FICO limits and buckets", () => {
  assert.match(P({ fico: "" }).why, /Enter a FICO/);
  assert.match(P({ fico: 299 }).why, /300 to 850/);
  assert.match(P({ fico: 851 }).why, /300 to 850/);
  assert.match(P({ fico: 639 }).why, /under the 640 minimum/);
  assert.strictEqual(P({ fico: 640, loan: 422500 }).ok, true);                 // 65% LTV
  assert.match(P({ fico: 640 }).why, /not offered at 75.00% LTV. Lower the LTV to 70%/);
  assert.match(P({ fico: 660, loan: 520000 }).why, /Lower the LTV to 75%/);
  const grid = fico => P({ fico }).lines[0][2];
  assert.deepStrictEqual([699, 700, 719, 720, 779, 780, 850].map(grid), [-1.5, -1, -1, -.625, -.25, -.125, -.125]);
});
test("LTV rounds up to two decimals before it is bucketed", () => {
  assert.strictEqual(ltvOf(487500, 650000), 75);
  assert.strictEqual(ltvOf(487526, 650000), 75.01);                           // 75.004% reads as 75.01, not 75.00
  assert.strictEqual(P({ loan: 487500 }).lines[0][2], -1);
  assert.strictEqual(P({ loan: 487526 }).lines[0][2], -1.75);
  assert.strictEqual(P({ loan: 520000 }).ok, true);                            // exactly 80
  assert.match(P({ loan: 520001 }).why, /over the 80% maximum/);
  for (const m of [55, 60, 65, 70, 75, 80]) for (const v of [123000, 650000, 999000, 1234500]) assert.strictEqual(ltvOf(v * m / 100, v), m);
  assert.match(P({ loan: 422500 }).lines[2][1], /65% or less/);
  assert.match(P({ loan: 422501 }).lines[2][1], /over 65%/);
});
test("DSCR is cut off at three decimals and the bucket matches what is shown", () => {
  assert.strictEqual(dscrOf(1250, 1000), 1.25);
  assert.strictEqual(dscrOf(1249.99, 1000), 1.249);
  assert.strictEqual(dscrOf(1150, 1000), 1.15);
  assert.strictEqual(dscrOf(999.9, 1000), 0.999);
  assert.strictEqual(dscrOf(100, 0), 0);
  for (let i = 0; i < 3000; i++) {
    const s = randomScenario(), e = price(s, s.rate); if (!e.ok) continue;
    const shown = +e.dscr.toFixed(3), adj = e.lines[1][2];
    assert.strictEqual(adj, shown >= 1.25 ? .25 : shown >= 1.15 ? 0 : shown >= 1 ? -.25 : shown >= .75 ? -1.25 : -2.5);
    assert.ok(e.dscr <= s.rent / e.pitia + 1e-9, "DSCR was rounded up");
  }
});
test("out-of-range comp, market move and negatives are refused, not silently changed", () => {
  assert.match(P({ comp: 2.76 }).why, /Broker comp/);
  assert.match(P({ comp: -0.1 }).why, /Broker comp/);
  assert.strictEqual(P({ comp: 2.75 }).ok, true);
  assert.match(P({ shift: 200.5 }).why, /Market move/);
  assert.strictEqual(P({ shift: -200 }).ok, true);
  assert.match(P({ rent: -1 }).why, /cannot be negative/);
  assert.match(P({ tia: -1 }).why, /cannot be negative/);
  assert.match(P({ value: 0 }).why, /Enter a property value/);
  assert.strictEqual(P({ value: 0 }).ltv, null);
  assert.match(P({}, 7.8).why, /Pick a note rate/);
});

/* ---- cap, comp, par ---- */
test("price cap follows the prepayment term", () => {
  const hi = { fico: 800, loan: 325000, purpose: "P", rent: 9000 };
  const a = P({ ...hi, ppp: 5 }, 9), b = P({ ...hi, ppp: 2 }, 9);
  assert.strictEqual(a.cap, 103.5); assert.strictEqual(a.capped, 103.5); assert.ok(a.lost > 0);
  assert.strictEqual(b.cap, 101.5); assert.strictEqual(b.capped, 101.5);
  const lo = capRate(clean({ ...base(), ...hi, ppp: 5 }), a);
  assert.ok(lo && lo.rate < 9 && lo.final >= a.final);
  for (const [r] of LADDER) { if (r >= lo.rate) break; const x = P({ ...hi, ppp: 5 }, r); assert.ok(!x.ok || x.final < a.final); }
  assert.strictEqual(capRate(clean(base()), P({}, 6.5)), null);
});
test("borrower-paid and lender-paid comp net the borrower the same dollars", () => {
  for (let i = 0; i < 1500; i++) {
    const s = randomScenario(), a = price({ ...s, comptype: "LPC" }, s.rate), b = price({ ...s, comptype: "BPC" }, s.rate);
    if (!a.ok) continue;
    assert.ok(Math.abs(a.netCash - b.netCash) < 0.01 * Math.max(1, s.loan / 1e5), `${a.netCash} vs ${b.netCash}`);
    assert.strictEqual(a.brokerFee, 0);
  }
});
test("float noise cannot turn par into a cost", () => {
  const e = P({ fico: 800, loan: 325000, purpose: "P", rent: 9000, ppp: 0, comp: 0.1, shift: -140 }, 9);   // 104.25 - 1.4 capped to 101.5, less 0.1
  assert.strictEqual(e.final, 101.4);
  const par = P({ fico: 800, loan: 325000, purpose: "P", rent: 9000, ppp: 0, comp: 1.5 }, 9);
  assert.strictEqual(par.final, 100); assert.strictEqual(par.points, 0); assert.strictEqual(par.cash, 0);
  assert.strictEqual(E.usd(-0.2), "$0"); assert.strictEqual(E.usd(-0.6), "-$1"); assert.strictEqual(E.sg(-1e-13), "0.000");
});
test("par rate is the lowest rate at or above par", () => {
  for (let i = 0; i < 1500; i++) {
    const s = randomScenario(), par = parRate(s);
    const all = LADDER.map(([r]) => price(s, r)).filter(e => e.ok && e.final >= 100);
    if (!all.length) assert.strictEqual(par, null); else assert.strictEqual(par.rate, all[0].rate);
  }
});

/* ---- levers ---- */
test("each lever reprices honestly and reaches the bucket it names", () => {
  let seen = 0;
  for (let i = 0; i < 3000; i++) {
    const s = randomScenario(), cur = price(s, s.rate); if (!cur.ok) continue;
    const mv = moves(s, cur);
    for (const m of mv) {
      assert.ok(Number.isFinite(m.delta) && Number.isFinite(m.usd));
      assert.ok(!/Borrower-paid/.test(m.t));
      if (m.capped) assert.ok(m.delta > 0);
      if (m.delta === 0) assert.ok(Math.abs(m.usd) < 0.01 || /loan to/.test(m.t), m.t + " " + m.usd);
      seen++;
    }
    for (let j = 1; j < mv.length; j++) assert.ok(mv[j - 1].delta >= mv[j].delta);
    const d = mv.find(m => /^DSCR /.test(m.t));
    if (d) { const t = +d.t.slice(5), rent2 = Math.ceil(t * cur.pitia); assert.ok(price({ ...s, rent: rent2 }, s.rate).dscr >= t); assert.ok(cur.dscr < t); }
    const l = mv.find(m => /^Lower the loan/.test(m.t));
    if (l) { const t = +l.t.match(/to (\d+)%/)[1]; assert.ok(cur.ltv > t); assert.strictEqual(ltvOf(Math.floor(s.value * t / 100), s.value) <= t, true); }
  }
  assert.ok(seen > 3000);
});

/* ---- Sixth Sense pricing sheet ---- */
// The same line is asserted in Sixth Sense's own check (test/pricing-sheet-check.html): the two sides must agree on it.
const SHEET = "SSP1[V=800000;L=450000;F=698;R=7.25;PU=CO;PT=sfr;RENT=4200;TIA=1250;PPP=5;IO=0;STR=0;T=30;D=20261129]#" + E.sheetSum("V=800000;L=450000;F=698;R=7.25;PU=CO;PT=sfr;RENT=4200;TIA=1250;PPP=5;IO=0;STR=0;T=30;D=20261129") + "#";
test("reads a Sixth Sense sheet, even wrapped and surrounded by other text", () => {
  const o = E.parseSheet("Sixth Sense Pricing parameters\nImport code\n" + SHEET.slice(0, 40) + "\n   " + SHEET.slice(40, 77) + " \n" + SHEET.slice(77) + "\nhttp://localhost 1/1");
  const r = E.fromSixthSense(o);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.set)), { value: 800000, loan: 450000, fico: 698, rent: 4200, tia: 1250, purpose: "CO", prop: "sfr", ppp: 5, io: false, str: false, rate: 7.25 });
  assert.strictEqual(r.notes.length, 0); assert.strictEqual(r.date, "11/29/2026");
  const e = price(clean({ ...base(), ...r.set }), r.set.rate);
  assert.strictEqual(e.ok, true); assert.strictEqual(e.ltv, 56.25);
});
test("a damaged or missing sheet code is refused with a reason", () => {
  assert.throws(() => E.parseSheet(SHEET.replace("L=450000", "L=950000")), /check number/);
  assert.throws(() => E.parseSheet("just some text"), /No Sixth Sense import code/);
  assert.throws(() => E.parseSheet(""), /No Sixth Sense import code/);
  assert.throws(() => E.parseSheet("SSP2[V=1]#1#"), /newer format/);
  const mk = b => E.parseSheet("SSP1[" + b + "]#" + E.sheetSum(b) + "#");
  assert.throws(() => E.fromSixthSense(mk("F=700")), /no loan amount/);
});
test("sheet values the sample sheet lacks are mapped with a note", () => {
  const mk = b => E.fromSixthSense(E.parseSheet("SSP1[" + b + "]#" + E.sheetSum(b) + "#"));
  let r = mk("V=500000;L=300000;F=0;R=7.3;PU=P;PT=u58;PPP=7;IO=1;STR=1;T=40");
  assert.strictEqual(r.set.prop, "multi"); assert.strictEqual(r.set.ppp, 5); assert.strictEqual(r.set.io, true); assert.strictEqual(r.set.str, true); assert.strictEqual(r.set.rate, 7.25);
  assert.strictEqual(r.notes.length, 5);
  r = mk("V=500000;L=300000;R=12;PT=castle");
  assert.strictEqual(r.set.rate, 9); assert.strictEqual("prop" in r.set, false); assert.strictEqual(r.notes.length, 2);
  for (const pt of ["sfr", "condo", "nwcondo", "condotel", "u2", "u34", "u58", "mixed", "coop", "modular", "rural"]) assert.ok(E.PROP_ADJ[mk("V=1;L=1;PT=" + pt).set.prop], pt);
});

console.log(`${passed} passed, ${failed.length} failed`);
failed.forEach(f => console.log("  FAIL " + f));
process.exit(failed.length ? 1 : 0);

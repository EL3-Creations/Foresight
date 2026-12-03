// Loads the pricing engine straight out of the page, so the tests run the code that ships.
const fs = require("fs"), vm = require("vm"), path = require("path");
module.exports = function load(file) {
  const html = fs.readFileSync(file || path.join(__dirname, "..", "index.html"), "utf8");
  const js = html.slice(html.lastIndexOf("<script>") + 8, html.lastIndexOf("</script>"));
  const engine = js.slice(0, js.indexOf("/* ---------- read form"));
  const names = ["LADDER","LTV_MAX","FICO_MIN","GRID","DSCR_ADJ","SIZE_ADJ","PROP_ADJ","PPP_ADJ","LOCK_ADJ","CAP_LONG","CAP_SHORT","LOAN_MIN","LOAN_MAX","price","parRate","moves","usd","sg","p3","ltvIdx","ficoIdx","purposeAdj"];
  const opt = ["r3","ltvOf","dscrOf","clean","capRate","LIMITS","sheetSum","parseSheet","fromSixthSense"];
  return vm.runInNewContext(engine + `;({${names.join(",")},${opt.map(n => `${n}: typeof ${n} === "undefined" ? undefined : ${n}`).join(",")}})`, { document: {}, Math, Infinity });
};

// Tests de la logique pure de web/motd.js (éditeur de MOTD).
// Usage : node scripts/test-motd.js
"use strict";
const fs = require("fs"), vm = require("vm"), assert = require("assert"), path = require("path");
const ctx = { console };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../web/motd.js"), "utf8"), ctx);
const M = ctx.MOTD;

let n = 0;
const test = (name, fn) => { fn(); n++; console.log("ok -", name); };

test("& -> § : couleurs, formats, hexadécimal et & littéral", () => {
  assert.strictEqual(M.ampToSection("&aVert &lGras &r&&"), "§aVert §lGras §r&");
  assert.strictEqual(M.ampToSection("&#FF8800X"), "§x§f§f§8§8§0§0X");
  assert.strictEqual(M.ampToSection("&zpas un code"), "&zpas un code");
  assert.strictEqual(M.ampToSection("&Ab"), "§ab", "majuscules acceptées");
});

test("§ -> & et retour : aller-retour sans perte", () => {
  for (const s of ["§aBonjour §l§nmonde§r !", "§x§1§2§3§4§5§6hex", "a & b", "§6★ §eMon serveur §6★"]) {
    assert.strictEqual(M.ampToSection(M.sectionToAmp(s)), s);
  }
  assert.strictEqual(M.sectionToAmp("§x§f§f§0§0§0§0Rouge"), "&#ff0000Rouge");
});

test(".properties : échappement et lecture (Unicode, §, retour à la ligne)", () => {
  const motd = "§aHello ★\n§bLigne 2 \\ fin";
  const esc = M.propsEscape(motd);
  assert.strictEqual(esc, "\\u00A7aHello \\u2605\\n\\u00A7bLigne 2 \\\\ fin");
  assert.ok(/^[\x20-\x7e]*$/.test(esc), "ASCII pur");
  assert.strictEqual(M.propsUnescape(esc), motd);
  assert.strictEqual(M.propsEscape("\u{1F600}"), "\\uD83D\\uDE00", "paire de substitution");
  assert.strictEqual(M.propsUnescape("\\uD83D\\uDE00"), "\u{1F600}");
  assert.strictEqual(M.propsUnescape("a\\:b\\=c"), "a:b=c");
  assert.strictEqual(M.propsEscape(" debut"), "\\u0020debut", "l'espace initial serait perdu au chargement");
});

test("analyse : une couleur réinitialise les formats, §r remet tout à zéro", () => {
  const [line] = M.parse("§lGras §cRouge §nSoul§rNormal");
  assert.strictEqual(JSON.stringify(line.map((g) => g.text)), JSON.stringify(["Gras ", "Rouge ", "Soul", "Normal"]));
  assert.ok(line[0].bold && !line[1].bold, "§c retire le gras");
  assert.strictEqual(line[1].color, "#ff5555");
  assert.ok(line[2].underline && line[2].color === "#ff5555");
  assert.ok(!line[3].underline && line[3].color === null);
});

test("analyse : hexadécimal, lignes, § orphelin", () => {
  const lines = M.parse("§x§1§2§3§4§5§6A\n§bB");
  assert.strictEqual(lines.length, 2);
  assert.strictEqual(lines[0][0].color, "#123456");
  assert.strictEqual(M.plain("§aab§k§lc\n§x§1§2d"), "abc\nd", "§x incomplet ignoré, codes retirés");
  assert.strictEqual(M.plain("100 §? ok"), "100 §? ok");
});

test("aperçu HTML : tout est échappé, seules des couleurs validées sont écrites", () => {
  const html = M.toHtml("§c<script>alert(1)</script> & \"x\"");
  assert.ok(!html.includes("<script>"), html);
  assert.ok(html.includes("&lt;script&gt;") && html.includes("&amp;") && html.includes("&quot;"));
  assert.ok(/style="color:#ff5555"/.test(html));
  assert.ok(!/style="[^"]*[;<(]/.test(html.replace("color:#ff5555", "")), "aucun style libre");
  assert.ok(M.toHtml("§kmystère").includes('data-t="mystère"'));
});

test("centrage : ajoute des espaces, jamais de coupe, idempotent", () => {
  const short = M.centerLine("§aHi");
  assert.ok(short.startsWith(" ") && short.endsWith("§aHi"));
  assert.strictEqual(M.centerLine(short), short, "recentrer ne change rien");
  const long = "x".repeat(60);
  assert.strictEqual(M.centerLine(long), long, "ligne trop large : inchangée");
  assert.ok(M.lineWidth("§lab") > M.lineWidth("ab"), "le gras est plus large");
});

test("dégradé : hex ou 16 couleurs, espaces non colorés, & protégé", () => {
  const g = M.gradient("AB C", ["#ff0000", "#0000ff"], { mode: "hex" });
  assert.strictEqual(g, "&#ff0000A&#800080B &#0000ffC", g);
  const bold = M.gradient("ab", ["#ff0000", "#00ff00"], { mode: "hex", bold: true });
  assert.ok(bold.startsWith("&#ff0000&la") && bold.includes("&#00ff00&lb"), bold);
  const legacy = M.gradient("aaaa", ["#ff5555", "#ff5555"], { mode: "legacy" });
  assert.strictEqual(legacy, "&caaaa", "pas de code répété");
  assert.strictEqual(M.gradient("a&b", ["#ff0000", "#0000ff"], { mode: "legacy" }).includes("&&"), true);
  assert.strictEqual(M.gradient("x", ["#ff0000"], {}), "x", "un seul point : texte inchangé");
  assert.strictEqual(M.nearestLegacy("#fe0101"), "4"); assert.strictEqual(M.nearestLegacy("#ff5656"), "c");
  // Le texte produit se relit correctement.
  assert.strictEqual(M.plain(M.ampToSection(g)), "AB C");
});

test("palettes complètes", () => {
  assert.strictEqual(M.COLORS.length, 16);
  assert.strictEqual(M.FORMATS.map((f) => f[0]).join(""), "lonmkr");
  assert.ok(M.SPECIAL_CHARS.length >= 40 && new Set(M.SPECIAL_CHARS).size === M.SPECIAL_CHARS.length);
});

console.log(`\n${n} tests OK`);

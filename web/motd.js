// Logique pure de l'éditeur de MOTD (message d'accueil Minecraft) : codes de couleur, formats, couleurs hexadécimales,
// dégradés, échappement du format .properties, aperçu. Aucun accès au DOM ici : testé par scripts/test-motd.js.
//
// Vocabulaire :
//  - « texte & »  : ce que l'utilisateur tape (&a = vert, &l = gras, &#ff8800 = couleur hexadécimale, && = un vrai &).
//  - « texte § »  : ce que Minecraft lit (§a, §l, §x§f§f§8§8§0§0).
//  - « valeur .properties » : le texte § échappé comme l'attend server.properties (§, \n, \uXXXX).
"use strict";
(function (root) {
  const COLORS = [
    ["0", "#000000", "Noir", "Black"], ["1", "#0000AA", "Bleu foncé", "Dark blue"], ["2", "#00AA00", "Vert foncé", "Dark green"], ["3", "#00AAAA", "Cyan foncé", "Dark aqua"],
    ["4", "#AA0000", "Rouge foncé", "Dark red"], ["5", "#AA00AA", "Violet", "Purple"], ["6", "#FFAA00", "Or", "Gold"], ["7", "#AAAAAA", "Gris", "Gray"],
    ["8", "#555555", "Gris foncé", "Dark gray"], ["9", "#5555FF", "Bleu", "Blue"], ["a", "#55FF55", "Vert", "Green"], ["b", "#55FFFF", "Cyan", "Aqua"],
    ["c", "#FF5555", "Rouge", "Red"], ["d", "#FF55FF", "Rose", "Pink"], ["e", "#FFFF55", "Jaune", "Yellow"], ["f", "#FFFFFF", "Blanc", "White"],
  ];
  const COLOR_BY_CODE = Object.fromEntries(COLORS.map(([c, hex]) => [c, hex]));
  const FORMATS = [["l", "Gras", "Bold"], ["o", "Italique", "Italic"], ["n", "Souligné", "Underline"], ["m", "Barré", "Strikethrough"], ["k", "Obfusqué", "Obfuscated"], ["r", "Réinitialiser", "Reset"]];

  // Caractères qui s'affichent correctement dans la liste des serveurs (police par défaut du jeu, ou repli Unicode).
  const SPECIAL_CHARS = ["★", "☆", "✦", "✧", "✪", "❤", "♥", "♦", "♣", "♠", "●", "○", "◆", "◇", "■", "□", "▲", "▼", "►", "◄", "➤", "➜", "»", "«", "›", "‹", "•", "·", "✔", "✘", "✖", "⚔", "⚡", "☀", "☁", "☠", "☺", "♪", "♫", "✿", "❄", "❖", "∞", "™", "©", "®", "▪", "│", "┃", "║", "═", "─"];

  // ── texte & ⇄ texte § ──
  const AMP_RE = /&&|&#([0-9a-fA-F]{6})|&([0-9a-fk-orA-FK-OR])/g;
  function ampToSection(text) {
    return String(text).replace(AMP_RE, (m, hex, code) => {
      if (m === "&&") return "&";
      if (hex) return "§x" + hex.toLowerCase().split("").map((d) => "§" + d).join("");
      return "§" + code.toLowerCase();
    });
  }
  const HEX_SECTION_RE = /§x§([0-9a-fA-F])§([0-9a-fA-F])§([0-9a-fA-F])§([0-9a-fA-F])§([0-9a-fA-F])§([0-9a-fA-F])/g;
  function sectionToAmp(text) {
    return String(text)
      .replace(/&/g, "&&")
      .replace(HEX_SECTION_RE, (m, a, b, c, d, e, f) => "&#" + (a + b + c + d + e + f).toLowerCase())
      .replace(/§([0-9a-fk-orA-FK-OR])/g, (m, c) => "&" + c.toLowerCase());
  }

  // ── valeur .properties ⇄ texte § ──
  function propsUnescape(value) {
    let out = "";
    for (let i = 0; i < value.length; i++) {
      const ch = value[i];
      if (ch !== "\\") { out += ch; continue; }
      const n = value[++i];
      if (n === undefined) break;
      if (n === "u" && /^[0-9a-fA-F]{4}$/.test(value.slice(i + 1, i + 5))) { out += String.fromCharCode(parseInt(value.slice(i + 1, i + 5), 16)); i += 4; }
      else if (n === "n") out += "\n";
      else if (n === "t") out += "\t";
      else if (n === "r") out += "\r";
      else if (n === "f") out += "\f";
      else out += n;
    }
    return out;
  }
  function propsEscape(text) {
    let out = "";
    for (let i = 0; i < text.length; i++) {
      const ch = text[i], code = text.charCodeAt(i);
      if (ch === "\\") out += "\\\\";
      else if (ch === "\n") out += "\\n";
      else if (ch === "\r") continue;
      else if (ch === "\t") out += "\\t";
      else if (code < 0x20 || code > 0x7e || (ch === " " && i === 0)) out += "\\u" + code.toString(16).toUpperCase().padStart(4, "0");
      else out += ch;
    }
    return out;
  }

  // ── analyse ──
  const emptyStyle = () => ({ color: null, bold: false, italic: false, underline: false, strike: false, obf: false });
  // Renvoie une liste de lignes ; chaque ligne est une liste de segments { text, ...style }.
  function parse(sectionText) {
    const lines = [[]];
    let st = emptyStyle(), buf = "";
    const flush = () => { if (buf) { lines[lines.length - 1].push({ text: buf, ...st }); buf = ""; } };
    const s = String(sectionText);
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === "\n") { flush(); lines.push([]); continue; }
      if (ch !== "§") { buf += ch; continue; }
      const code = (s[i + 1] || "").toLowerCase();
      if (code === "x") {
        const digits = [];
        for (let k = 0; k < 6; k++) { if (s[i + 2 + 2 * k] === "§" && /[0-9a-fA-F]/.test(s[i + 3 + 2 * k] || "")) digits.push(s[i + 3 + 2 * k]); else break; }
        if (digits.length === 6) { flush(); st = { ...emptyStyle(), color: "#" + digits.join("").toLowerCase() }; i += 13; continue; }
        i += 1; continue; // « §x » incomplet : ignoré
      }
      if (COLOR_BY_CODE[code]) { flush(); st = { ...emptyStyle(), color: COLOR_BY_CODE[code].toLowerCase() }; i += 1; continue; }
      if (code === "r") { flush(); st = emptyStyle(); i += 1; continue; }
      if ("lonmk".includes(code) && code) {
        flush();
        st = { ...st, bold: st.bold || code === "l", italic: st.italic || code === "o", underline: st.underline || code === "n", strike: st.strike || code === "m", obf: st.obf || code === "k" };
        i += 1; continue;
      }
      buf += ch; // un § suivi d'autre chose : affiché tel quel, comme le fait le jeu
    }
    flush();
    return lines;
  }

  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // HTML d'aperçu. Les couleurs ne viennent que de notre analyse (#rrggbb validé) : rien n'est injecté tel quel.
  function toHtml(sectionText) {
    return parse(sectionText).map((segs) => segs.map((g) => {
      const cls = ["mc-seg", g.bold && "b", g.italic && "i", g.underline && "u", g.strike && "s", g.obf && "k"].filter(Boolean).join(" ");
      const style = g.color && /^#[0-9a-f]{6}$/.test(g.color) ? ` style="color:${g.color}"` : "";
      return `<span class="${cls}"${style}${g.obf ? ` data-t="${esc(g.text)}"` : ""}>${esc(g.text)}</span>`;
    }).join("")).join("<br>");
  }

  const plain = (sectionText) => parse(sectionText).map((segs) => segs.map((g) => g.text).join("")).join("\n");

  // ── largeur d'affichage (pixels de police Minecraft, espacement compris) : pour centrer ──
  const W = { " ": 4, "!": 2, '"': 5, "'": 3, "(": 5, ")": 5, "*": 5, ",": 2, ".": 2, ":": 2, ";": 2, "<": 5, ">": 5, "@": 7, "I": 4, "[": 4, "]": 4, "f": 5, "i": 2, "k": 5, "l": 3, "t": 4, "|": 2, "~": 7, "`": 3, "{": 5, "}": 5, "‹": 4, "›": 4, "•": 4, "·": 2 };
  const charWidth = (ch) => W[ch] ?? (ch.charCodeAt(0) > 0x7e ? 7 : 6);
  function lineWidth(sectionLine) {
    return parse(sectionLine).flat().reduce((sum, g) => sum + [...g.text].reduce((w, ch) => w + charWidth(ch) + (g.bold ? 1 : 0), 0), 0);
  }
  // Ajoute des espaces en tête pour centrer la ligne dans `target` pixels (la zone de texte de la liste fait ~270 px).
  function centerLine(sectionLine, target = 270) {
    const trimmed = sectionLine.replace(/^ +/, "");
    const w = lineWidth(trimmed);
    const pad = Math.max(0, Math.floor((target - w) / 2 / 4));
    return " ".repeat(pad) + trimmed;
  }

  // ── dégradés ──
  const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const rgbToHex = (rgb) => "#" + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
  function nearestLegacy(hex) {
    const [r, g, b] = hexToRgb(hex);
    let best = COLORS[0], bd = Infinity;
    for (const c of COLORS) {
      const [cr, cg, cb] = hexToRgb(c[1]);
      const d = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
      if (d < bd) { bd = d; best = c; }
    }
    return best[0];
  }
  // Dégradé entre plusieurs couleurs « #rrggbb » (>= 2). `mode` : "hex" (Minecraft 1.16+) ou "legacy" (16 couleurs, tous clients).
  // Renvoie du texte & prêt à être inséré. Les espaces ne reçoivent pas de couleur.
  function gradient(text, stops, { mode = "hex", bold = false, italic = false, underline = false, strike = false } = {}) {
    const chars = [...String(text)];
    const colors = (stops || []).filter((c) => /^#[0-9a-fA-F]{6}$/.test(c));
    if (!chars.length || colors.length < 2) return chars.join("").replace(/&/g, "&&");
    const fmt = (bold ? "&l" : "") + (italic ? "&o" : "") + (underline ? "&n" : "") + (strike ? "&m" : "");
    const visible = chars.filter((c) => c !== " ").length;
    let n = 0, out = "", last = null;
    for (const ch of chars) {
      if (ch === " ") { out += ch; continue; }
      const t = visible === 1 ? 0 : n / (visible - 1);
      n++;
      const pos = t * (colors.length - 1), seg = Math.min(colors.length - 2, Math.floor(pos)), f = pos - seg;
      const a = hexToRgb(colors[seg]), b = hexToRgb(colors[seg + 1]);
      const hex = rgbToHex(a.map((v, i) => v + (b[i] - v) * f));
      const code = mode === "legacy" ? "&" + nearestLegacy(hex) : "&" + hex;
      // En mode 16 couleurs on ne répète pas un code identique ; le format doit suivre chaque couleur (une couleur réinitialise les formats).
      if (mode === "legacy" && code === last) { out += ch === "&" ? "&&" : ch; continue; }
      last = code;
      out += code + fmt + (ch === "&" ? "&&" : ch);
    }
    return out;
  }

  root.MOTD = { COLORS, FORMATS, SPECIAL_CHARS, ampToSection, sectionToAmp, propsUnescape, propsEscape, parse, toHtml, plain, lineWidth, centerLine, gradient, nearestLegacy };
})(typeof window !== "undefined" ? window : globalThis);

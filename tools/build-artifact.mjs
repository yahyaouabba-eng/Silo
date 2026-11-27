// Assemble une version « fichier unique » de Silo (pour un aperçu en ligne, sans service worker).
import { readFileSync, writeFileSync } from "node:fs";
const lire = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const module = (f) => lire(f).replace(/^import .*$/gm, "").replace(/^export (const|function|async function)/gm, "$1");
const js = ["engine/rules.js", "engine/engine.js", "engine/bulletin.js", "docs.js", "app.js"].map(module).join("\n;\n").replace(/if \("serviceWorker" in navigator.*$/m, "");
const html = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Silo</title>
<meta name="description" content="Votre impôt sur le revenu, calculé au fil de l'année, sur votre appareil.">
<style>${lire("styles.css")}</style>
<div id="app"></div>
<script type="module">${js}</script>
`;
writeFileSync(new URL("../dist/silo.html", import.meta.url), html);
console.log("dist/silo.html", html.length, "octets");

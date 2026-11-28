// dist/ のビルド結果を、JS/CSS を埋め込んだ1枚のHTML (dist/artifact.html) にまとめる。
// 公開ページ (head/body タグなし・<title> 先頭) の形式に合わせる。
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dist = "dist";
const html = readFileSync(join(dist, "index.html"), "utf8");
const jsFile = readdirSync(join(dist, "assets")).find((f) => f.endsWith(".js"));
if (!jsFile) throw new Error("dist/assets に JS がありません。先に npm run build を実行してください");
const js = readFileSync(join(dist, "assets", jsFile), "utf8").replaceAll("</script", "<\\/script");

const title = /<title>([\s\S]*?)<\/title>/.exec(html)?.[1] ?? "ギアマイナー";
const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
const body = /<body>([\s\S]*?)<\/body>/.exec(html)?.[1].replace(/<script[\s\S]*?<\/script>/g, "").trim() ?? "";

const out = `<title>${title}</title>
<style>
:root { color-scheme: dark; }
${style}
</style>
${body}
<script type="module">
${js}
</script>
`;
writeFileSync(join(dist, "artifact.html"), out);
console.log(`dist/artifact.html: ${(out.length / 1024).toFixed(0)} KB`);

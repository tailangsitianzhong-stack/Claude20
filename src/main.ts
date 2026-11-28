import { startApp } from "./ui/app";

startApp();

// ホーム画面に追加して使うときのオフライン対応。
// 単一HTML版 (manifest なし) や開発中は登録しない。
if (import.meta.env.PROD && "serviceWorker" in navigator && document.querySelector('link[rel="manifest"]')) {
  navigator.serviceWorker.register("./sw.js").catch(() => { /* 登録できなくても動く */ });
}

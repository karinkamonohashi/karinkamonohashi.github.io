#!/usr/bin/env node
// content/ の JSON から、index.html と works/<slug>.html を作る。
//
//   node scripts/build.mjs          作って書き込む
//   node scripts/build.mjs --check  書き込まず、今のHTMLが最新かだけ調べる(0: 最新 / 1: 古い / 2: エラー)
//
// 文章の中で使える記法は3つだけ:
//   |        折り返してよい場所(文節の区切り)
//   \n       必ず改行する場所
//   **文字** 強調

import { access, mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// この目印があるHTMLだけを、作品が消えたときに片づける
const MARK = "<!-- 自動生成: scripts/build.mjs が content/ から作りました。直すときは content/ のほうを直してください。 -->";
// トップのページ内リンクで使っている名前
const RESERVED = ["main", "works", "about", "awards", "skills", "contact"];

// 技術の印。だれと書いたかを丸で表す: 自分（塗った丸）、授業（線の丸）、AIと一緒（重なる2つの丸）
const MARKS = {
  solo: '<circle class="k" cx="12" cy="8" r="5"/>',
  class: '<circle cx="12" cy="8" r="5"/>',
  pair: '<circle cx="8" cy="8" r="5"/><circle cx="16" cy="8" r="5"/>',
};

/** 利用者にそのまま見せてよいエラー */
export class UserError extends Error {}

// ---- 文字 ----

export function escapeHtml(value) {
  const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(value).replace(/[&<>"']/g, (c) => map[c]);
}

// 文節の頭の空白は、まとまりの外に出さないと消えてしまう
const phrase = (part) => `${part.startsWith(" ") ? " " : ""}<span class="n">${part.trimStart()}</span>`;

/** 記法をHTMLにする */
export function format(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .split("\n")
    .map((line) => (line.includes("|") ? line.split("|").map(phrase).join("") : line))
    .join("<br>");
}

/** 記法を取りのぞく(タイトルや alt に使う) */
export function plain(text) {
  return escapeHtml(text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/[|\n]/g, ""));
}

// ---- 読み込みと確認 ----

async function readJson(root, file) {
  try {
    return JSON.parse(await readFile(path.join(root, file), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") throw new UserError(`${file} がありません。`);
    if (error instanceof SyntaxError) {
      throw new UserError(`${file}: JSONとして読めません。カンマや " の抜けを確かめてください(${error.message})。`);
    }
    throw error;
  }
}

/** content/works/ の作品を order 順に返す。_ で始まるファイルは読まない */
export async function loadWorks(root = ROOT) {
  const files = (await readdir(path.join(root, "content/works"))).filter((f) => f.endsWith(".json") && !f.startsWith("_"));
  const works = await Promise.all(files.map(async (f) => ({
    ...(await readJson(root, `content/works/${f}`)),
    slug: f.replace(/\.json$/, ""),
    file: `content/works/${f}`,
  })));
  return works.sort((a, b) => a.order - b.order);
}

const isText = (value) => typeof value === "string" && value.trim() !== "";
const list = (value) => (Array.isArray(value) ? value : []);

const exists = (root, file) => access(path.join(root, file)).then(() => true, () => false);

/** 直すべき所を、日本語の文の配列で返す。空なら問題なし */
export async function validate({ site, works, root }) {
  const errors = [];
  const need = (file, object, keys) => {
    for (const key of keys) {
      if (!isText(object?.[key.split(/[. ]/).pop()])) errors.push(`${file}: 「${key}」がないか、空です。文字を入れてください。`);
    }
  };

  const siteFile = "content/site.json";
  need(siteFile, site, ["name", "affiliation", "github", "headline", "intro", "description", "about"]);
  need(siteFile, site.awards, ["awards.title"]);
  need(siteFile, site.skills, ["skills.title"]);
  for (const key of ["awards.items", "activities", "skills.groups"]) {
    const value = key.split(".").reduce((object, part) => object?.[part], site);
    if (!Array.isArray(value)) errors.push(`${siteFile}: 「${key}」がありません。[ ] で囲んだ一覧を入れてください。`);
  }
  for (const award of list(site.awards?.items)) {
    need(siteFile, award, ["result", "scale", "event", "role"]);
    if (award.work && !works.some((w) => w.slug === award.work)) {
      errors.push(`${siteFile}: 実績の work「${award.work}」に当たる content/works/${award.work}.json がありません。`);
    }
  }
  for (const row of list(site.activities)) need(siteFile, row, ["label", "value"]);

  // 技術の value は空でもよい(その行は画面に出ない)
  for (const row of list(site.skills?.groups)) {
    need(siteFile, row, ["label"]);
    if (row.mark && !MARKS[row.mark]) errors.push(`${siteFile}: 技術の mark「${row.mark}」は使えません。${Object.keys(MARKS).join("、")} のどれかにしてください。`);
    for (const item of list(row.items)) need(siteFile, item, ["label", "value"]);
  }

  const seenSlug = new Map();
  const seenOrder = new Map();
  for (const work of works) {
    const { file, slug } = work;
    need(file, work, ["name", "summary", "role", "build", "tech"]);

    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
      errors.push(`${file}: ファイル名は、半角の小文字・数字・ハイフンだけにしてください(ページのURLになります)。`);
    }
    if (RESERVED.includes(slug)) errors.push(`${file}: 「${slug}」はトップのほかの場所で使っている名前です。違うファイル名にしてください。`);
    const twin = seenSlug.get(slug.toLowerCase());
    if (twin) errors.push(`${file}: ${twin} と名前(slug)が重なっています。どちらかのファイル名を変えてください。`);
    seenSlug.set(slug.toLowerCase(), file);

    if (!Number.isFinite(work.order)) errors.push(`${file}: 「order」に、並び順の数字を入れてください。`);
    else if (seenOrder.has(work.order)) {
      errors.push(`${file}: 「order」の ${work.order} が ${seenOrder.get(work.order)} と重なっています。違う数字にしてください。`);
    } else seenOrder.set(work.order, file);

    if (!isText(work.period)) errors.push(`${file}: 「period」に時期を入れてください(例: 2026年11月)。`);

    // 選ぶ所の絵。なければ、画面の画像を代わりに使う
    const { art, color, dark } = work.scene ?? {};
    if (color || dark) {
      for (const [key, value] of [["color", color], ["dark", dark]]) {
        if (!/^#[0-9a-f]{6}$/i.test(value ?? "")) errors.push(`${file}: 「scene.${key}」の「${value ?? ""}」は使えません。#dce7e6 のような形で、color と dark の両方を書いてください。`);
      }
    }
    if (art && !(await exists(root, art))) {
      errors.push(`${file}: 絵 ${art} が見つかりません。ファイルを置くか、「scene.art」を "" にしてください。`);
    }

    // 画像
    const shots = list(work.screens);
    if (shots.length < 1 || shots.length > 3) {
      errors.push(`${file}: 「screens」が ${shots.length} 枚です。トップに出す画面を、1枚から3枚入れてください。`);
    }
    const cutouts = list(work.sections).flatMap((s) => list(s.items)).map((item) => item.image).filter(Boolean);
    if (!list(work.detailScreens).length) errors.push(`${file}: 「detailScreens」に、画像を1枚以上入れてください。`);
    for (const image of [...shots, ...list(work.detailScreens), ...cutouts]) {
      if (!isText(image.src)) {
        errors.push(`${file}: 画像の「src」がありません(例: images/sample.webp)。`);
        continue;
      }
      if (!isText(image.alt)) errors.push(`${file}: ${image.src} の「alt」がありません。何が写っているかを書いてください。`);
      if (!(image.width > 0 && image.height > 0)) errors.push(`${file}: ${image.src} の「width」と「height」に、画像の大きさを入れてください。`);
      if (!(await exists(root, image.src))) errors.push(`${file}: 画像 ${image.src} が見つかりません。ファイルを置くか、「src」を直してください。`);
    }

    // 本文とリンク
    if (!list(work.sections).length) errors.push(`${file}: 「sections」に、課題などの本文を1つ以上入れてください。`);
    for (const section of list(work.sections)) {
      need(file, section, ["sections の title"]);
      if (!list(section.items).length) errors.push(`${file}: 「${section.title}」の「items」が空です。`);
      for (const item of list(section.items)) need(file, item, [`「${section.title}」の text`]);
    }
    if (work.more) need(file, work.more, ["more.title", "more.text"]);
    for (const link of list(work.links)) {
      need(file, link, ["links の label"]);
      if (!/^https?:\/\//.test(link.url ?? "")) errors.push(`${file}: リンク「${link.label}」の「url」を https:// から書いてください。`);
    }
  }

  return errors;
}

// ---- GitHubの記録 ----

const formatDate = (date) => {
  const [y, m, d] = date.split("-").map(Number);
  return `${y}年${m}月${d}日`;
};

/** 同じ年なら終わりの年を省く。同じ日なら1つだけ書く */
export function formatPeriod(first, last) {
  if (first === last) return formatDate(first);
  const end = formatDate(last);
  return `${formatDate(first)}〜${first.slice(0, 4) === last.slice(0, 4) ? end.slice(5) : end}`;
}

// ---- 部品 ----

const FONT = "https://fonts.googleapis.com/css2?family=Zen+Maru+Gothic:wght@400;500&display=swap";

const isWide = (image) => image.width > image.height;
/** 作品の面の class と色。明るい画面と暗い画面の2色を渡す */
const face = (name, { scene }) => (scene?.color
  ? `class="${name} tone" style="--c: light-dark(${scene.color}, ${scene.dark})"`
  : `class="${name}"`);

const img = ({ src, width, height, alt }, base = "", lazy = false) =>
  `<img src="${base}${escapeHtml(src)}" width="${Number(width)}" height="${Number(height)}"${lazy ? ' loading="lazy"' : ""} alt="${plain(alt)}">`;

const row = ([label, value]) => `
          <div><dt>${format(label)}</dt><dd>${format(value)}</dd></div>`;

/** 値のある行だけを並べる */
const rows = (entries) => entries.filter(([, value]) => isText(value)).map(row).join("");

/** 最初のリンクと「詳しく見る」には、どの作品のものかを読み上げ用に付ける */
const link = (work, href, label) =>
  `<a class="link" href="${escapeHtml(href)}">${format(label)}<span class="vh">（${plain(work.name)}）</span></a>`;

// 明るさの切り替え。選んだ明るさをブラウザに覚えさせ、端末の設定と同じに戻したら忘れて、また端末に合わせる。
// 開いた瞬間に違う色が見えないように、<head> で動かす
const THEME_SCRIPT = `<script>
    (() => {
      const root = document.documentElement;
      const system = matchMedia("(prefers-color-scheme: dark)");
      const fromSystem = () => (system.matches ? "dark" : "light");
      const load = () => { try { return localStorage.getItem("theme"); } catch { return null; } };
      const save = (theme) => { try { theme ? localStorage.setItem("theme", theme) : localStorage.removeItem("theme"); } catch {} };
      const apply = () => { const saved = load(); root.dataset.theme = saved === "dark" || saved === "light" ? saved : fromSystem(); };
      apply();
      system.addEventListener("change", apply);
      addEventListener("storage", apply);
      addEventListener("pageshow", (event) => { if (event.persisted) apply(); });
      document.addEventListener("click", (event) => {
        if (!event.target.closest(".theme")) return;
        const next = root.dataset.theme === "dark" ? "light" : "dark";
        root.dataset.theme = next;
        save(next === fromSystem() ? null : next);
      });
    })();
  </script>`;

const THEME_BUTTON = `<button class="theme" type="button" aria-label="明るい画面と暗い画面を切り替える" title="明るい画面と暗い画面を切り替える">
        <svg class="crescent" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>
        <svg class="sun" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>
      </button>`;

function page({ site, title, description, base, body }) {
  const home = base ? "../index.html" : "";
  const meta = { title: escapeHtml(title), description: escapeHtml(description) };
  return `<!doctype html>
${MARK}
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${meta.title}</title>
  <meta name="description" content="${meta.description}">
  <meta property="og:title" content="${meta.title}">
  <meta property="og:description" content="${meta.description}">
  ${THEME_SCRIPT}
  <link rel="icon" href="${base}favicon.svg" type="image/svg+xml">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="${FONT}">
  <link rel="stylesheet" href="${base}style.css">
</head>
<body>
  <a class="skip" href="#main">本文へ移動</a>
  <header class="wrap head">
    <a class="brand${base ? "" : " big"}" href="${base}index.html">${plain(site.name)}</a>
    <div class="menu">
      <nav aria-label="メニュー">
        <ul>
          <li><a href="${home}#works">作品</a></li>
          <li><a href="${home}#awards">実績</a></li>
          <li><a href="${home}#skills">技術</a></li>
          <li><a href="${home}#contact">連絡先</a></li>
        </ul>
      </nav>
      ${THEME_BUTTON}
    </div>
  </header>

  <main id="main" tabindex="-1">
${body}
  </main>
</body>
</html>
`;
}

// ---- トップ ----

/** 選ぶ所の1件。場面と絵がない作品は、名前と画面の画像を出す */
const choice = (work, art) => `
        <li><a href="#${work.slug}"><span class="art">${art ?? img({ ...work.screens[0], alt: "" })}</span>${format(work.scene?.title || work.name)}${work.scene?.title ? `<span class="vh">（${plain(work.name)}）</span>` : ""}</a></li>`;

/** 選ぶと開く1件 */
function panel(work) {
  const title = work.scene?.title;
  const [main] = list(work.links);
  return `
      <section ${face("work", work)} id="${work.slug}" tabindex="-1" aria-labelledby="${work.slug}-h">
        <div class="wrap">
          <div class="lead">
            <h3 id="${work.slug}-h">${format(work.name)}</h3>${title ? `
            <p class="voice">${format(title)}</p>` : ""}
            <p class="sum">${format(work.summary)}</p>${work.topText ? `
            <p class="sum">${format(work.topText)}</p>` : ""}
          </div>
          <div class="screens">${work.screens.map((image) => `<div class="shot${isWide(image) ? " wide" : ""}">${img(image)}</div>`).join("")}</div>
          <div class="text">
            <p class="links">${main ? link(work, main.url, main.label) : ""}${link(work, `works/${work.slug}.html`, "詳しく見る")}</p>${work.topNote ? `
            <p class="small">${format(work.topNote)}</p>` : ""}
            <dl class="facts">${rows([["担当", work.role], ["実装", work.build], ["技術", work.tech]])}${isText(work.future) ? row(["これから", work.future]).replace("<div>", '<div class="next">') : ""}
            </dl>
          </div>
        </div>
      </section>`;
}

// 選んだ作品だけを出す。動かないときは全作品が縦に並び、選ぶとその場所へ移る。
// until-found にすると、閉じている作品もページ内検索で見つかる
const SCRIPT = `<script>
    (() => {
      const links = [...document.querySelectorAll(".pick a")];
      const panels = links.map((a) => document.getElementById(a.hash.slice(1)));
      const stage = document.querySelector(".stage");
      const still = matchMedia("(prefers-reduced-motion: reduce)");
      let now = -1;
      let moves = [];
      const open = (n) => {
        now = n;
        links.forEach((a, i) => {
          if (i === n) { a.setAttribute("aria-current", "true"); panels[i].removeAttribute("hidden"); }
          else { a.removeAttribute("aria-current"); panels[i].setAttribute("hidden", "until-found"); }
        });
      };
      // 下線は前の作品から今の作品へ、詳細は並び順の向きへ、横にすべらせる
      const slide = (n) => {
        moves.forEach((m) => m.cancel());
        const old = now;
        const from = links[old].getBoundingClientRect();
        const height = stage.offsetHeight;
        open(n);
        if (old === n || still.matches) return;
        const to = links[n].getBoundingClientRect();
        const height2 = stage.offsetHeight;
        const side = n > old ? 100 : -100;
        const timing = { duration: 650, easing: "cubic-bezier(.3, .7, .15, 1)" };
        panels[old].removeAttribute("hidden");
        moves = [
          links[n].animate({ transform: [\`translate(\${from.left - to.left}px, \${from.bottom - to.bottom}px) scaleX(\${from.width / to.width})\`, "none"] }, { ...timing, pseudoElement: "::after" }),
          panels[old].animate({ transform: ["none", \`translateX(\${-side}%)\`] }, timing),
          panels[n].animate({ transform: [\`translateX(\${side}%)\`, "none"] }, timing),
          stage.animate({ height: [\`\${height}px\`, \`\${height2}px\`] }, timing),
        ];
        // 途中でほかの作品を選んだときは、そちらの動きにまかせる
        moves[1].onfinish = () => { if (now !== old) panels[old].setAttribute("hidden", "until-found"); };
      };
      const fromHash = () => links.findIndex((a) => a.hash === location.hash);
      links.forEach((a, i) => {
        a.addEventListener("click", (event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          slide(i);
          history.replaceState(null, "", a.hash);
          panels[i].focus({ preventScroll: true });
          // 選ぶ所を画面の上へ送る。詳細を見ながら、続けてほかの作品も選べる
          document.querySelector(".pick").scrollIntoView();
        });
        panels[i].addEventListener("beforematch", () => open(i));
      });
      addEventListener("hashchange", () => { if (fromHash() >= 0) open(fromHash()); });
      stage.classList.add("on");
      open(Math.max(0, fromHash()));
    })();
  </script>`;

function renderIndex(site, works, arts) {
  const award = (item) => {
    const work = works.find((w) => w.slug === item.work);
    return `
          <div><dt class="result">${format(item.result)}</dt><dd>${format(item.event)}<span class="n">（${format(item.scale)}）</span><br>${format(item.role)}${work ? `<br><a class="link" href="works/${work.slug}.html">${plain(work.name)} の詳細を見る</a>` : ""}</dd></div>`;
  };
  const skill = ({ label, mark, value, note, items }) => `
          <section class="skill">
            <h3>${mark ? `<svg viewBox="0 0 24 16" aria-hidden="true" focusable="false">${MARKS[mark]}</svg>` : ""}<span>${format(label)}</span></h3>
            <div>${isText(note) ? `
              <p class="small">${format(note)}</p>` : ""}${isText(value) ? `
              <p>${format(value)}</p>` : ""}${list(items).length ? `
              <dl>${pairs(items)}
              </dl>` : ""}
            </div>
          </section>`;
  const pairs = (items) => rows(items.map(({ label, value }) => [label, value]));
  // 志望職種とメールは、書いたときだけ出す
  const job = isText(site.job) ? ` <span class="n">志望 ${format(site.job)}</span>` : "";
  const email = isText(site.email)
    ? `<a class="link" href="mailto:${escapeHtml(site.email)}">${escapeHtml(site.email)}</a>`
    : "";

  const body = `    <div class="wrap hero">
      <p class="small"><span class="n">${format(site.affiliation)}</span>${job}</p>
      <h1>${format(site.headline)}</h1>
      <p class="intro">${format(site.intro)}</p>
    </div>

    <section id="works" aria-labelledby="works-h">
      <h2 class="vh" id="works-h">作品</h2>${works.some((w) => w.scene?.art && w.scene.provisional) ? `
      <p class="wrap small">絵は仮のものです。</p>` : ""}
      <ul class="wrap pick${works.length > 3 ? " many" : ""}">${works.map((work) => choice(work, arts.get(work.slug))).join("")}
      </ul>
      <div class="stage">${works.map(panel).join("\n")}
      </div>
    </section>
    ${SCRIPT}

    <section class="band" id="about" aria-labelledby="about-h">
      <div class="wrap">
        <h2 id="about-h">自分について</h2>
        <p>${format(site.about)}</p>
      </div>
    </section>
    <section class="band" id="awards" aria-labelledby="awards-h">
      <div class="wrap">
        <h2 id="awards-h">${format(site.awards.title)}</h2>
        <div>
          <dl>${site.awards.items.map(award).join("")}
          </dl>${site.activities.length ? `
          <dl class="rest">${pairs(site.activities)}
          </dl>` : ""}
        </div>
      </div>
    </section>
    <section class="band" id="skills" aria-labelledby="skills-h">
      <div class="wrap">
        <h2 id="skills-h">${format(site.skills.title)}</h2>
        <div>${site.skills.groups.filter(({ value, items }) => isText(value) || list(items).length).map(skill).join("")}
        </div>
      </div>
    </section>
    <section class="band" id="contact" aria-labelledby="contact-h">
      <div class="wrap">
        <h2 id="contact-h">連絡先</h2>
        <p class="links">${email}<a class="link" href="${escapeHtml(site.github)}">GitHub</a></p>
      </div>
    </section>`;
  return page({ site, title: `${site.name}｜ポートフォリオ`, description: `${site.affiliation}、${site.name}のポートフォリオ。${site.description}`, base: "", body });
}

// ---- 作品のページ ----

function renderWork(site, work, next, record) {
  const figure = (image) => `
          <figure class="shot${isWide(image) ? " wide" : ""}">${img(image, "../")}${image.caption ? `<figcaption>${format(image.caption)}</figcaption>` : ""}</figure>`;

  const facts = [
    ["担当", work.role],
    ["実装", work.build],
    ["チーム", work.team],
    ["技術", work.tech],
    ["時期", record ? formatPeriod(record.firstCommit, record.lastCommit) : work.period],
    ["記録", record ? `${Number(record.commits)}回|（変更を記録したコミットの数）` : ""],
    ["これから", work.future],
  ];

  const section = ({ title, items }, i) => `
      <section>
        <h2>${format(title)}</h2>
        <div>${items.map(({ heading, text, image }) => `${heading ? `
          <h3>${format(heading)}</h3>` : ""}
          <p>${format(text)}</p>${image ? `
          <figure class="cutout">${img(image, "../", true)}${image.caption ? `<figcaption>${format(image.caption)}</figcaption>` : ""}</figure>` : ""}`).join("")}${i === 0 && work.origin ? `
          <p>${format(work.origin)}</p>` : ""}
        </div>
      </section>`;

  const body = `    <div ${face("top", work)}>
      <div class="wrap">
        <a class="link small" href="../index.html#${work.slug}">作品一覧へ戻る</a>
        <h1>${format(work.name)}</h1>
        <p class="sum">${format(work.summary)}</p>
        <div class="strip">${work.detailScreens.map(figure).join("")}
        </div>
      </div>
    </div>

    <div class="wrap about">
      <section>
        <h2>概要</h2>
        <div>
          <dl class="facts">${rows(facts)}
          </dl>${list(work.links).length ? `
          <p class="links">${work.links.map(({ label, url }) => `<a class="link" href="${escapeHtml(url)}">${format(label)}</a>`).join("")}</p>` : ""}${work.note ? `
          <p class="small">${format(work.note)}</p>` : ""}
        </div>
      </section>${work.sections.map(section).join("")}${work.more ? `
      <details>
        <summary>もっと詳しく：${format(work.more.title)}</summary>
        <p>${format(work.more.text)}</p>
      </details>` : ""}
    </div>

    <nav class="wrap links end" aria-label="ほかの作品">${next ? `
      <a class="link" href="${next.slug}.html">次の作品：${plain(next.name)}</a>` : ""}
      <a class="link" href="../index.html#${work.slug}">作品一覧へ戻る</a>
    </nav>`;
  return page({ site, title: `${work.name.replaceAll("|", "")}｜${site.name}`, description: `${work.name}。${work.summary}`.replace(/[|\n]/g, ""), base: "../", body });
}

// ---- 実行 ----

const readOptional = (file) => readFile(file, "utf8").catch((error) => {
  if (error.code === "ENOENT") return null;
  throw error;
});

/** 戻り値は終了コード */
export async function build({ root = ROOT, check = false, log = console } = {}) {
  const site = await readJson(root, "content/site.json");
  const all = await loadWorks(root);
  const errors = await validate({ site, works: all, root });
  if (errors.length) throw new UserError(`直す所が ${errors.length} 件あります。\n- ${errors.join("\n- ")}`);

  // 記録がなくても作れる。そのときは、時期は JSON の period を使い、コミット数は出さない
  const saved = await readOptional(path.join(root, "data/github.json"));
  const records = saved ? (await readJson(root, "data/github.json")).projects ?? {} : {};

  const works = all.filter((w) => !w.draft);
  // SVGの絵はページに直接入れて、明るい画面と暗い画面で色を変える。ほかの形式は画像として出す
  const arts = new Map(await Promise.all(works.filter((w) => w.scene?.art).map(async ({ slug, scene: { art } }) =>
    [slug, art.endsWith(".svg")
      ? (await readFile(path.join(root, art), "utf8")).replace(/<!--[\s\S]*?-->|<\?xml[\s\S]*?\?>/g, "").trim().replace("<svg", '<svg aria-hidden="true" focusable="false"')
      : `<img src="${escapeHtml(art)}" alt="">`])));
  const pages = new Map([["index.html", renderIndex(site, works, arts)]]);
  works.forEach((work, i) => {
    const next = works.length > 1 ? works[(i + 1) % works.length] : null;
    pages.set(`works/${work.slug}.html`, renderWork(site, work, next, work.repo ? records[work.slug] : null));
  });

  const changed = [];
  for (const [file, html] of pages) {
    if (await readOptional(path.join(root, file)) !== html) changed.push(file);
  }
  const removed = [];
  for (const name of await readdir(path.join(root, "works")).catch(() => [])) {
    const file = `works/${name}`;
    if (!name.endsWith(".html") || pages.has(file)) continue;
    if ((await readFile(path.join(root, file), "utf8")).includes(MARK)) removed.push(file);
  }

  const summary = [...changed, ...removed.map((file) => `${file}(消す)`)].join(", ");
  if (check) {
    log.log(summary ? `最新ではありません: ${summary}\nnode scripts/build.mjs を実行してください。` : "最新です");
    return summary ? 1 : 0;
  }
  await mkdir(path.join(root, "works"), { recursive: true });
  for (const file of changed) await writeFile(path.join(root, file), pages.get(file));
  for (const file of removed) await rm(path.join(root, file));
  log.log(summary ? `書き込みました: ${summary}` : "変更はありません");
  return 0;
}

/** コマンドとして動かす。使える指定は --check だけ */
export async function runCommand(command) {
  const args = process.argv.slice(2);
  try {
    const unknown = args.filter((arg) => arg !== "--check");
    if (unknown.length) throw new UserError(`使えない指定です: ${unknown.join(" ")}(使えるのは --check だけです)`);
    process.exitCode = await command({ check: args.includes("--check") });
  } catch (error) {
    console.error(`エラー: ${error instanceof UserError ? error.message : `処理できませんでした: ${error.message}`}`);
    process.exitCode = 2;
  }
}

export const isMain = async (url) => Boolean(process.argv[1]) && url === pathToFileURL(await realpath(process.argv[1])).href;

if (await isMain(import.meta.url)) await runCommand(build);

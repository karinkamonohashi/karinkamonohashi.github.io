import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ROOT, UserError, build, format, plain } from "./build.mjs";

const image = { src: "images/a.webp", width: 780, height: 1688, alt: "画面" };
const work = (over = {}) => ({
  order: 1, name: "作品", summary: "助けるアプリです。",
  screens: [image], role: "企画", period: "2026年1月", text: "本文です。", tech: "HTML", ...over,
});
const site = {
  name: "名前", affiliation: "所属", github: "https://example.com",
  headline: "見出し", intro: "はじめに", description: "説明", about: "自分",
  awards: { title: "実績", items: [] }, activities: [],
  skills: { title: "技術", groups: [] },
};

/** 一時フォルダに content/ を作る。works は { slug: 上書き } */
async function setup(t, works, siteOver = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "build-"));
  t.after(() => rm(root, { recursive: true }));
  await Promise.all(["content/works", "images"].map((dir) => mkdir(path.join(root, dir), { recursive: true })));
  await writeFile(path.join(root, "images/a.webp"), "");
  await writeFile(path.join(root, "content/site.json"), JSON.stringify({ ...site, ...siteOver }));
  let order = 0;
  for (const [slug, over] of Object.entries(works)) {
    order += 1;
    await writeFile(path.join(root, `content/works/${slug}.json`), JSON.stringify(work({ order, ...over })));
  }
  return {
    root,
    run: (check = false) => build({ root, check, log: { log() {} } }),
    read: (file) => readFile(path.join(root, file), "utf8"),
  };
}

test("記法: 折り返し、改行、強調だけをHTMLにし、ほかはエスケープする", () => {
  assert.equal(format("a|b\n**c**"), '<span class="n">a</span><span class="n">b</span><br><b>c</b>');
  assert.equal(format("a| b"), '<span class="n">a</span> <span class="n">b</span>');
  assert.equal(format('<img src=x>&"'), "&lt;img src=x&gt;&amp;&quot;");
  assert.equal(plain("a|**b**\n<c>"), "ab&lt;c&gt;");
});

test("技術: 値が空の行は出さない", async (t) => {
  const groups = [
    { label: "書ける行", value: "" },
    { label: "勉強中の行", mark: "solo", value: "Python" },
    { label: "まとまり", mark: "pair", note: "補足", items: [{ label: "画面", value: "React" }] },
  ];
  const { run, read } = await setup(t, { a: {} }, { skills: { title: "技術", groups } });
  assert.equal(await run(), 0);
  const html = await read("index.html");
  assert.match(html, /<span>勉強中の行<\/span><\/h3>\s*<div>\s*<p>Python<\/p>/);
  assert.match(html, /まとまり[\s\S]*補足[\s\S]*<dt>画面<\/dt><dd>React<\/dd>/);
  assert.equal(html.match(/<svg viewBox="0 0 24 16"/g).length, 2, "印は、出ている行の数だけ");
  assert.doesNotMatch(html, /書ける行/);
});

test("志望職種とメール: 書いたときだけ出す", async (t) => {
  const none = await setup(t, { a: {} });
  assert.equal(await none.run(), 0);
  assert.doesNotMatch(await none.read("index.html"), /志望|mailto:/);

  const both = await setup(t, { a: {} }, { job: "エンジニア", email: "a@example.com" });
  await both.run();
  const html = await both.read("index.html");
  assert.match(html, /志望 エンジニア/);
  assert.match(html, /href="mailto:a@example\.com"/);
});

test("見た目: style.css を変えると、読み込むURLも変わる", async (t) => {
  const { root, run, read } = await setup(t, { a: {} });
  const version = async () => (await read("index.html")).match(/href="style\.css\?v=([0-9a-f]{8})"/)[1];
  await run();
  const before = await version();
  await writeFile(path.join(root, "style.css"), "body {}");
  assert.equal(await run(true), 1);
  await run();
  assert.notEqual(await version(), before);
});

test("明るさの切り替え: ボタンと、色が決まる前に動くスクリプトがある", async (t) => {
  const { run, read } = await setup(t, { a: {} });
  await run();
  const html = await read("index.html");
  assert.equal(html.match(/<button class="theme" type="button" aria-label="[^"]+"/g)?.length, 1);
  assert.ok(html.indexOf("dataset.theme") < html.indexOf('rel="stylesheet"'));
});

test("作る: 名前が入り、2回目は変わらない", async (t) => {
  const { run, read } = await setup(t, { a: {}, c: { name: "<c>" } }, { name: "山田" });
  assert.equal(await run(true), 1, "まだ作っていない");
  assert.equal(await run(), 0);
  assert.equal(await run(true), 0, "作ったあとは最新");
  const html = await read("index.html");
  assert.match(html, /<title>.*山田.*<\/title>/);
  assert.match(html, /og:title" content=".*山田/);
  assert.match(html, /<h3 id="c-h">&lt;c&gt;<\/h3>/);
});

test("トップ: 全作品を選べて、選ぶ先が1つずつある。下書きは出ない", async (t) => {
  const { run, read } = await setup(t, { a: {}, b: {}, c: {}, d: { draft: true } });
  await run();
  const html = await read("index.html");
  assert.deepEqual([...html.matchAll(/<li><a href="#([abcd])"/g)].map((m) => m[1]), ["a", "b", "c"]);
  assert.deepEqual([...html.matchAll(/<section class="work" id="(\w)"/g)].map((m) => m[1]), ["a", "b", "c"]);
  assert.doesNotMatch(html, /pick many/);

  const four = await setup(t, { a: {}, b: {}, c: {}, d: {} });
  await four.run();
  assert.match(await four.read("index.html"), /pick many/, "4件からは列を増やす");
});

test("場面と絵: SVGは直接入れ、ほかの形式は画像で出し、なければ名前と画面を使う", async (t) => {
  const { root, run, read } = await setup(t, {
    a: { scene: { title: "疲れた日", art: "images/a.svg", color: "#ddeeff", dark: "#112233", provisional: true } },
    b: { scene: { title: "", art: "images/a.webp" } },
    c: { name: "名前だけ" },
  });
  await writeFile(path.join(root, "images/a.svg"), '<?xml version="1.0"?><!-- メモ --><svg viewBox="0 0 1 1"></svg>');
  await run();
  const html = await read("index.html");
  assert.match(html, /<span class="art"><svg aria-hidden="true" focusable="false" viewBox="0 0 1 1"><\/svg><\/span>疲れた日/);
  assert.match(html, /<span class="art"><img src="images\/a\.webp" alt=""><\/span>作品/);
  assert.match(html, /<span class="art"><img [^>]*width="780"[^>]*alt=""><\/span>名前だけ/);
  assert.match(html, /class="work tone" style="--c: light-dark\(#ddeeff, #112233\)" id="a"/);
  assert.match(html, /絵は仮のもの/);
});

test("作品: 時期、結果、担当、文章、リンクをトップだけで読める", async (t) => {
  const links = [{ label: "試す", url: "https://example.com/1" }, { label: "コード", url: "https://github.com/o/r" }];
  const { run, read } = await setup(t, { a: { result: "決勝進出", links, note: "見本です。" }, b: {} });
  await run();
  const [, a, b] = (await read("index.html")).split('<section class="work"');
  assert.match(a, /2026年1月<\/span> <span class="n">決勝進出<\/span> <span class="n">企画[\s\S]*本文です。[\s\S]*HTML[\s\S]*example\.com\/1[\s\S]*github\.com\/o\/r"><svg [\s\S]*見本です。/);
  assert.equal(a.match(/class="link"[^>]*><svg/g).length, 1, "印はGitHubだけ");
  assert.match(b, /2026年1月<\/span> <span class="n">企画/);
  assert.doesNotMatch(b.split("</section>")[0], /class="(links|small)"/);
});

test("画面: 2枚以上なら ＜ ＞ が出て、1枚なら出ない", async (t) => {
  const { run, read } = await setup(t, { a: { screens: [{ ...image, caption: "予定" }, image] }, b: {} });
  await run();
  const [, a, b] = (await read("index.html")).split('<section class="work"');
  assert.match(a, /<figcaption>予定<\/figcaption>[\s\S]*aria-label="前の画面"[\s\S]*1 \/ 2[\s\S]*aria-label="次の画面"/);
  assert.equal(a.match(/loading="lazy"/g).length, 1, "見えていない画面は、あとで読み込む");
  assert.doesNotMatch(b.split("</section>")[0], /class="turn"/);
});

test("実績から、作品の場所へ移れる", async (t) => {
  const items = [{ result: "決勝", scale: "9チーム", event: "大会", role: "発表", work: "a" }];
  const { run, read } = await setup(t, { a: {} }, { awards: { title: "実績", items } });
  await run();
  assert.match(await read("index.html"), /href="#a">作品</);
});

test("下書きと _ で始まるものは出さない", async (t) => {
  const { run, read } = await setup(t, { a: {}, b: { draft: true }, _template: {} });
  await run();
  assert.equal((await read("index.html")).match(/<section class="work"/g).length, 1);
});

test("間違いは、ファイル名と直し方を書いたエラーで止め、何も書かない", async (t) => {
  const cases = [
    [{ a: { summary: "" } }, /content\/works\/a\.json: 「summary」が/],
    [{ a: { role: "" } }, /「role」が/],
    [{ a: { text: "" } }, /「text」が/],
    [{ a: { screens: [] } }, /「screens」に、画面の画像を1枚以上/],
    [{ a: { scene: { title: "場面", color: "red", dark: "#112233" } } }, /「scene\.color」の「red」は使えません/],
    [{ a: { scene: { title: "場面", color: "#ddeeff" } } }, /「scene\.dark」の「」は使えません/],
    [{ a: { scene: { title: "場面", art: "images/none.svg" } } }, /絵 images\/none\.svg が見つかりません/],
    [{ works: {} }, /「works」はトップのほかの場所/],
    [{ a: { screens: [{ ...image, src: "images/none.webp" }] } }, /画像 images\/none\.webp が見つかりません/],
    [{ a: { screens: [{ ...image, alt: "" }] } }, /images\/a\.webp の「alt」がありません/],
    [{ a: {}, b: { order: 1 } }, /「order」の 1 が content\/works\/a\.json と重なって/],
    [{ "A b": {} }, /ファイル名は、半角の小文字/],
    [{ a: { links: [{ label: "x", url: "javascript:alert(1)" }] } }, /https:\/\/ から/],
  ];
  for (const [works, message] of cases) {
    const { root, run } = await setup(t, works);
    await assert.rejects(run(), (error) => error instanceof UserError && message.test(error.message), String(message));
    await assert.rejects(access(path.join(root, "index.html")));
  }
});

test("slug の重複を見つける", async () => {
  const { validate } = await import("./build.mjs");
  const works = ["content/works/a.json", "content/works/A.json"].map((file, i) => ({ ...work({ order: i }), slug: file.slice(14, -5), file }));
  const errors = await validate({ site, works, root: ROOT });
  assert.ok(errors.some((e) => /重なっています.*ファイル名/.test(e)));
});

test("このリポジトリの内容に間違いがなく、HTMLが最新", async () => {
  assert.equal(await build({ check: true, log: { log() {} } }), 0);
});

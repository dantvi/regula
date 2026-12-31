import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_SECTION_LENGTH,
  parseRegulation,
  parseRegulationList,
} from "../src/parse";

const URL_ = "https://www.av.se/afs-20991/";
const p = (text: string) => `<div class="paragraph"><p>${text}</p></div>`;
const sign = (id: string, n: string) =>
  `<span id="${id}" class="section-sign">${n}&nbsp;§</span>`;

function page(
  rules: string,
  options: { info?: string; appendices?: string } = {},
) {
  return `<html><body><h1>Den här webbplatsen använder kakor</h1>
    <h1>Testföreskrifter (AFS 2099:1) om test</h1><p>${options.info ?? ""}</p>
    <div class="provision"><div class="document"><div class="root">
    <div class="preamble" id="preamble">${p("Inledning.")}</div>
    <div class="rules" id="rules">${rules}</div>
    <div class="transitionalregulations"><h2>Övergångsbestämmelser</h2>
      ${p("Denna författning träder i kraft den 1&nbsp;januari&nbsp;2025.")}</div>
    <div class="appendices" id="appendices">${options.appendices ?? ""}</div>
    </div></div></div></body></html>`;
}
const provisions = (html: string) =>
  parseRegulation(html, URL_).sections.filter((s) => s.kind === "provision");

test("splits rules into sections with chapter, heading and link", () => {
  const html = page(`
    <h2 id="a">Avdelning I: Allmänt</h2><h3 id="a1">1 kap. Regler</h3>
    <h4 id="a1b">Syfte</h4>${sign("a1b1§", "1")}${p("&nbsp;Första.")}${p("Andra.")}
    <h3 id="a2">2 kap. Mer</h3><h4 id="a2b">Krav</h4>${sign("a2b1§", "1")}${p("Tredje.")}`);
  assert.deepEqual(provisions(html), [
    {
      kind: "provision",
      chapter: "1 kap. Regler",
      heading: "Avdelning I: Allmänt > Syfte",
      section: "1 §",
      url: `${URL_}#a1b1%C2%A7`,
      content: "Första.\nAndra.",
    },
    {
      kind: "provision",
      chapter: "2 kap. Mer",
      heading: "Avdelning I: Allmänt > Krav",
      section: "1 §",
      url: `${URL_}#a2b1%C2%A7`,
      content: "Tredje.",
    },
  ]);
});

test("keeps general recommendations apart from the binding text", () => {
  const html = page(`<h2 id="a">Syfte</h2>${sign("a1", "1")}${p("Ska.")}
    <div class="general-recommendation"><div class="h2">Allmänna råd</div>${p("Bör.")}</div>`);
  const sections = parseRegulation(html, URL_).sections;
  assert.deepEqual(
    sections.map((s) => [s.kind, s.section, s.content]),
    [
      ["preamble", null, "Inledning."],
      ["provision", "1 §", "Ska."],
      ["general_recommendation", "1 §", "Bör."],
      [
        "transitional",
        null,
        "Denna författning träder i kraft den 1 januari 2025.",
      ],
    ],
  );
});

test("text below a lower heading continues the last section", () => {
  const html = page(`<h2 id="k">1 kap. Kemi</h2><h3 id="m">Märkning</h3>
    ${sign("m1", "1")}${p("Ett.")}<h4 id="f">Piktogram</h4>${p("Två.")}`);
  assert.deepEqual(
    provisions(html).map((s) => [s.section, s.heading, s.content]),
    [
      ["1 §", "Märkning", "Ett."],
      ["1 §", "Märkning > Piktogram", "Två."],
    ],
  );
});

test("names appendices and links to their closest heading", () => {
  const html = page(`<h2 id="a">Syfte</h2>${sign("a1", "1")}${p("Ska.")}`, {
    appendices: `<h2 id="b2">Bilaga&nbsp;2 Förbjudet</h2>${p("X.")}<h3 id="b2x">Del</h3>${p("Y.")}`,
  });
  const appendix = parseRegulation(html, URL_).sections.filter(
    (s) => s.kind === "appendix",
  );
  assert.deepEqual(
    appendix.map((s) => [s.section, s.url]),
    [
      ["Bilaga 2", `${URL_}#b2`],
      ["Bilaga 2", `${URL_}#b2x`],
    ],
  );
});

test("writes lists with the markers that other sections refer to", () => {
  const html = page(`<h2 id="a">Krav</h2>${sign("a1", "1")}
    <div class="paragraph"><p>Krav:</p>
    <ol style="--start: 2" class="provisionlist liststyle-decimal listsuffix-.">
      <li>${p("tre")}<ol class="provisionlist liststyle-lower-alpha listsuffix-)">
        <li>${p("a-krav")}</li><li>${p("b-krav")}</li></ol></li>
      <li>${p("fyra")}</li></ol>
    <ul><li>${p("punkt")}</li></ul></div>`);
  assert.equal(
    provisions(html)[0].content,
    "Krav:\n3. tre\n  a) a-krav\n  b) b-krav\n4. fyra\n- punkt",
  );
});

test("writes tables with merged cells and picture symbols", () => {
  const html = page(`<h2 id="a">Krav</h2>${sign("a1", "1")}
    <table><caption>Tabell 1</caption><tbody>
    <tr><th rowspan="2">Ämne</th><th colspan="2">Gräns</th></tr>
    <tr><th>ppm</th><th>mg/m<sup>3</sup></th></tr>
    <tr><td rowspan="2">Aceton</td><td>250</td><td>600</td></tr>
    <tr><td>500</td><td><img alt="Förbjudet" src="x"></td></tr></tbody></table>`);
  assert.equal(
    provisions(html)[0].content,
    [
      "Tabell 1",
      "Ämne | Gräns | Gräns",
      "Ämne | ppm | mg/m³",
      "Aceton | 250 | 600",
      "Aceton | 500 | [Bild: Förbjudet]",
    ].join("\n"),
  );
});

test("keeps footnotes and formulas, and drops links to guidance", () => {
  const html = page(`<h2 id="a">Krav</h2>
    <span class="provisioncmsurl"><a href="/x">Stöd och verktyg</a></span>${sign("a1", "1")}
    <div class="paragraph"><p>Text<button class="footnote" data-footnote="2">2</button> här.</p>
    <div class="provision__dialog-wrapper"><button class="provision__closedialog"></button>
    <div class="provision__dialog"><div class="footnote">${p("Se EU.")}</div></div></div></div>
    <div class="paragraph"><math><msub><mi>T</mi><mn>0</mn></msub><mo>=</mo>
    <msqrt><mfrac><mi>a</mi><mi>b</mi></mfrac></msqrt></math></div>`);
  assert.equal(
    provisions(html)[0].content,
    "Text [2] här.\n[2] Se EU.\nT_0 = √((a)/(b))",
  );
});

test("splits long sections and repeats the table header", () => {
  const row = `<tr><td>${"1".repeat(90)}</td><td>1</td></tr>`;
  const html = page(`<h2 id="a">Krav</h2>${sign("a1", "1")}
    <table><tr><th>Namn</th><th>Värde</th></tr>${row.repeat(100)}</table>`);
  const parts = provisions(html);
  assert.ok(parts.length > 1);
  for (const part of parts) {
    assert.ok(part.content.length <= MAX_SECTION_LENGTH + 20);
    assert.ok(part.content.startsWith("Namn | Värde\n"));
    assert.equal(part.section, "1 §");
  }
});

test("makes every row of a long table with words a section of its own", () => {
  const rows = Array.from(
    { length: 40 },
    (_, i) =>
      `<tr><td>Ämne nummer ${i} med ett långt namn</td><td>${i}</td><td></td></tr>`,
  ).join("");
  const html = page(`<h2 id="a">Krav</h2>${sign("a1", "1")}${p("Före.")}
    <table><caption>Tabell 1</caption>
    <tr><th rowspan="2">Namn</th><th>Värde</th><th rowspan="2">Not</th></tr><tr><th>mg/m<sup>3</sup></th></tr>${rows}</table>${p("Efter.")}`);
  const parts = provisions(html).map((s) => s.content);
  assert.equal(parts.length, 42);
  assert.equal(parts[0], "Före.");
  assert.equal(
    parts[8],
    "Tabell 1\nNamn: Ämne nummer 7 med ett långt namn\nVärde, mg/m³: 7",
  );
  assert.equal(parts[41], "Efter.");
});

const LIMITS = `<tr><th rowspan="2">Ämne</th><th colspan="2">Gräns</th></tr>
  <tr><th>ppm</th><th>mg/m<sup>3</sup></th></tr>`;
const filler = Array.from(
  { length: 40 },
  (_, i) => `<tr><td>Annat ämne ${i}</td><td>1</td><td>2</td></tr>`,
).join("");

test("rows in a group carry the name of the group", () => {
  const html = page(`<h2 id="a">Krav</h2>${sign("a1", "1")}<table>${LIMITS}
    <tr><td>Naturliga fibrer:</td><td colspan="2"></td></tr>
    <tr><td>- Asbest</td><td>1</td><td>2</td></tr>
    <tr><td>- Övriga</td><td>3</td><td>−</td></tr>
    <tr><td>Syntetiska fibrer:</td><td colspan="2"></td></tr>
    <tr><td>- Övriga</td><td>5</td><td>6</td></tr>
    <tr><td>Asbest Se fibrer</td><td></td><td></td></tr>${filler}</table>`);
  const parts = provisions(html).map((s) => s.content);
  assert.deepEqual(parts.slice(0, 5), [
    "Ämne: Naturliga fibrer: - Asbest\nGräns, ppm: 1\nGräns, mg/m³: 2",
    "Ämne: Naturliga fibrer: - Övriga\nGräns, ppm: 3\nGräns, mg/m³: −",
    "Ämne: Syntetiska fibrer: - Övriga\nGräns, ppm: 5\nGräns, mg/m³: 6",
    "Ämne: Asbest Se fibrer",
    "Ämne: Annat ämne 0\nGräns, ppm: 1\nGräns, mg/m³: 2",
  ]);
});

test("a cell across several columns is named after what they share", () => {
  const html = page(`<h2 id="a">Krav</h2>${sign("a1", "1")}<table>${LIMITS}
    <tr><td>Asbest</td><td colspan="2">0,01 fibrer/cm<sup>3</sup></td></tr>${filler}</table>
    <table><tr><th>Plats</th><th>Inne</th><th>Ute</th></tr>
    <tr><td>Rökning</td><td colspan="2">Förbjudet</td></tr></table>
    <table><tr><th>Arbete</th><th>Inne</th><th>Ute</th></tr>
    <tr><td>Rökning</td><td colspan="2">Förbjudet</td></tr>${filler}</table>`);
  const parts = provisions(html).map((s) => s.content);
  assert.equal(parts[0], "Ämne: Asbest\nGräns: 0,01 fibrer/cm³");
  assert.equal(
    parts[41],
    "Plats | Inne | Ute\nRökning | Förbjudet | Förbjudet",
  );
  assert.equal(parts[42], "Arbete: Rökning\nInne, Ute: Förbjudet");
});

test("reads amendment and validity dates", () => {
  const rules = `<h2 id="a">Syfte</h2>${sign("a1", "1")}${p("Ska.")}`;
  const plain = parseRegulation(page(rules), URL_);
  assert.equal(plain.identifier, "AFS 2099:1");
  assert.equal(plain.title, "Testföreskrifter (AFS 2099:1) om test");
  assert.equal(plain.effectiveFrom, "2025-01-01");
  assert.equal(plain.amendedThrough, null);
  assert.equal(plain.repealedFrom, null);

  const amended = parseRegulation(
    page(rules, {
      info: `Ändringar är införda till och med AFS 2100:2. Genom AFS 2101:1
        upphävs dessa föreskrifter från och med 2101-01-20.`,
    }),
    URL_,
  );
  assert.equal(amended.amendedThrough, "AFS 2100:2");
  assert.equal(amended.repealedFrom, "2101-01-20");
});

test("fails on pages that are not regulations or have empty sections", () => {
  assert.throws(() => parseRegulation("<h1>404</h1>", URL_), /look like/);
  assert.throws(() => parseRegulation(page(p("Text")), URL_), /0 of 0/);
  assert.throws(
    () =>
      parseRegulation(
        page(`${sign("a1", "1")}${sign("a2", "2")}${p("Text")}`),
        URL_,
      ),
    /1 of 2/,
  );
});

test("lists only regulations in force", () => {
  const link = (n: string) =>
    `<li><a href="/afs-${n}/">AFS 2023:${n} X</a></li>`;
  const html = `<a href="/meny/">AFS 2023:9</a><h2>Gällande grundföreskrifter i nummerordning</h2>
    <ul>${link("1")}${link("2")}</ul><h2>Kommande grundföreskrifter</h2><ul>${link("3")}</ul>`;
  assert.deepEqual(parseRegulationList(html, "https://www.av.se/f/"), [
    "https://www.av.se/afs-1/",
    "https://www.av.se/afs-2/",
  ]);
  assert.throws(() => parseRegulationList("<h2>Annat</h2>", URL_));
});

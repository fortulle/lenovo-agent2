import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8");

test("browser shell exposes the complete management navigation and overlay roots", () => {
  const html = read("public/index.html");
  for (const view of ["overview", "agent", "topology", "alarms", "audit"]) {
    assert.match(html, new RegExp(`data-view=["']${view}["']`));
  }
  assert.match(html, /id="login-panel"/);
  assert.match(html, /id="dialog-root"/);
  assert.match(html, /id="toast-root"/);
});

test("frontend is split into safe API, state, component, overview, and rack modules", () => {
  for (const path of [
    "public/js/api.js",
    "public/js/state.js",
    "public/js/components.js",
    "public/js/views/overview.js",
    "public/js/views/rack-detail.js",
  ]) assert.equal(existsSync(path), true, `${path} should exist`);

  assert.match(read("public/js/api.js"), /class ApiError/);
  assert.match(read("public/js/state.js"), /export function setRoute/);
  assert.match(read("public/js/views/overview.js"), /data-rack-id/);
  assert.match(read("public/js/views/rack-detail.js"), /reserve_u/);
});

test("frontend source contains no legacy mojibake and avoids raw server-data HTML", () => {
  const files = [
    "public/index.html",
    "public/js/app.js",
    "public/js/components.js",
    "public/js/views/overview.js",
    "public/js/views/rack-detail.js",
  ].filter(existsSync).map(read).join("\n");
  assert.doesNotMatch(files, /鏈烘埧|鎬昏|璀︾ず|閮ㄧ讲|鍔熻€?/);
  assert.doesNotMatch(files, /\.innerHTML\s*=/);
});

test("visual system defines the single-line-diagram palette and responsive focus states", () => {
  for (const path of [
    "public/css/tokens.css",
    "public/css/layout.css",
    "public/css/components.css",
    "public/css/views.css",
  ]) assert.equal(existsSync(path), true, `${path} should exist`);

  const css = ["tokens", "layout", "components", "views"].map((name) => read(`public/css/${name}.css`)).join("\n");
  assert.match(css, /--busbar-copper/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /@media\s*\(max-width:\s*900px\)/);
});

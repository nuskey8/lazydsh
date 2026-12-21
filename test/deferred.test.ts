import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { providerPatch, providers } from "../src/catalog.ts";
import { Context } from "@deepseek-ai/cordis";
import {
  activateDeferredPlugins,
  applyDeferredPatches,
  canDeferEveryRow,
  selectAllDeferredPlugins,
  selectDeferredPlugins,
} from "../src/deferred.ts";

test("deferred selection keeps enabled rows with their module and config", () => {
  const entries = [
    { id: "plugin-manager", name: "@deepseek-ai/dsh-plugin-manager" },
    { id: "tool-web", name: "@deepseek-ai/dsh-tool-web", config: { pageSize: 2 } },
    { id: "llm", name: "@deepseek-ai/dsh-llm" },
  ];
  assert.deepEqual(selectDeferredPlugins(entries), [
    { id: "plugin-manager", name: "@deepseek-ai/dsh-plugin-manager" },
    { id: "tool-web", name: "@deepseek-ai/dsh-tool-web", config: { pageSize: 2 } },
  ]);
});

test("deferred selection respects disabled rows and platform expressions", () => {
  const entries = [
    {
      id: "plugin-manager",
      name: "plugin-manager",
      disabled: { js: "!ctx.get('profileContext')" },
    },
    { id: "otel", name: "otel", disabled: true },
    { id: "tool-bash", name: "tool-bash", disabled: { js: "process.platform === 'win32'" } },
  ];
  assert.deepEqual(selectDeferredPlugins(entries), [
    { id: "plugin-manager", name: "plugin-manager" },
  ]);
});

test("full deferral selects every enabled row except the launcher", () => {
  const expression = { js: "process.platform" };
  const entries = [
    { id: "lazydsh", name: "./plugin.ts" },
    { id: "llm", name: "@deepseek-ai/dsh-llm" },
    { id: "schedule", name: "@deepseek-ai/dsh-schedule", inject: ["lazydshApp"] },
    { id: "otel", name: "@deepseek-ai/dsh-otel", disabled: true },
    { id: "plugin-manager", name: "@deepseek-ai/dsh-plugin-manager", disabled: expression },
    { id: "tool-bash", name: "@deepseek-ai/dsh-tool-bash", disabled: expression },
    { id: "tool-pwsh", name: "@deepseek-ai/dsh-tool-pwsh", disabled: expression },
  ];
  const selected = selectAllDeferredPlugins(entries);
  assert.deepEqual(
    selected.map((plugin) => plugin.id).sort(),
    [
      "llm",
      "plugin-manager",
      "schedule",
      process.platform === "win32" ? "tool-pwsh" : "tool-bash",
    ].sort(),
  );
  assert.deepEqual(selected.find((plugin) => plugin.id === "schedule")?.inject, ["lazydshApp"]);
});

test("deferred config patches leave user-provided values in control", () => {
  const rows = [
    { id: "llm-pi-ai", name: "llm-pi-ai" },
    {
      id: "other",
      name: "other",
      config: { provided: true, nested: { keep: 1 } },
    },
  ];
  const patched = applyDeferredPatches(rows, [
    { id: "llm-pi-ai", config: { providers: { deepseek: {} } } },
    { id: "other", config: { provided: false, added: 2 } },
  ]);
  assert.deepEqual(patched, [
    { id: "llm-pi-ai", name: "llm-pi-ai", config: { providers: { deepseek: {} } } },
    {
      id: "other",
      name: "other",
      config: { provided: true, nested: { keep: 1 }, added: 2 },
    },
  ]);
});

test("deferred config patches deep-merge nested objects while user values win", () => {
  // The catalog registers every provider so a saved route can open; a profile
  // patch that configures a subset must not drop the rest of that table.
  const rows = [
    {
      id: "llm-pi-ai",
      name: "@deepseek-ai/dsh-llm-pi-ai",
      config: {
        providers: {
          nvidia: { apiKeyEnv: "NVIDIA_API_KEY" },
          openrouter: { apiKeyEnv: "OPENROUTER_API_KEY" },
        },
        retries: 3,
      },
    },
  ];
  const patched = applyDeferredPatches(rows, [
    {
      id: "llm-pi-ai",
      config: {
        providers: {
          "opencode-go": {},
          openrouter: { apiKeyEnv: "DEFAULT_ENV" },
        },
        retries: 1,
      },
    },
  ]);
  assert.deepEqual(patched, [
    {
      id: "llm-pi-ai",
      name: "@deepseek-ai/dsh-llm-pi-ai",
      config: {
        providers: {
          "opencode-go": {},
          nvidia: { apiKeyEnv: "NVIDIA_API_KEY" },
          openrouter: { apiKeyEnv: "OPENROUTER_API_KEY" },
        },
        retries: 3,
      },
    },
  ]);
});

test("a profile patch configuring a provider subset keeps the catalog adapters", () => {
  // Regression for #74: the saved route may name any catalog provider, so a
  // patch that only configures a few of them must not unregister the rest.
  const rows = [
    {
      id: "llm-pi-ai",
      name: "@deepseek-ai/dsh-llm-pi-ai",
      config: {
        providers: {
          nvidia: { apiKeyEnv: "NVIDIA_API_KEY" },
          openrouter: { apiKeyEnv: "OPENROUTER_API_KEY" },
        },
      },
    },
  ];
  const [patched] = applyDeferredPatches(rows, providerPatch());
  const configured = (patched.config as { providers: Record<string, unknown> }).providers;
  for (const provider of providers.filter((id) => id !== "deepseek-official"))
    assert.ok(provider in configured, `catalog provider ${provider} lost its adapter`);
  assert.deepEqual(configured.nvidia, { apiKeyEnv: "NVIDIA_API_KEY" });
  assert.deepEqual(configured.openrouter, { apiKeyEnv: "OPENROUTER_API_KEY" });
});

test("deferred config patches replace arrays instead of merging them", () => {
  const rows = [{ id: "tool", name: "tool", config: { models: ["a", "b"], nested: { keep: 1 } } }];
  const patched = applyDeferredPatches(rows, [
    { id: "tool", config: { models: ["c"], nested: { drop: 2 } } },
  ]);
  assert.deepEqual(patched, [
    { id: "tool", name: "tool", config: { models: ["a", "b"], nested: { keep: 1, drop: 2 } } },
  ]);
});

test("full deferral falls back when the composition uses Loader-only features", () => {
  assert.equal(
    canDeferEveryRow([
      { id: "llm", name: "@deepseek-ai/dsh-llm" },
      { id: "settings", name: "@deepseek-ai/dsh-settings", disabled: { js: "profileContext" } },
    ]),
    true,
  );
  assert.equal(canDeferEveryRow([{ id: "group", name: "group", group: true }]), false);
  assert.equal(
    canDeferEveryRow([{ id: "mystery", name: "mystery", disabled: { js: "something" } }]),
    false,
  );
});

test("deferred plugins activate on the root context", async () => {
  const ctx = new Context();
  const probe =
    "data:text/javascript," +
    encodeURIComponent("export default function probe() { globalThis.__lazydshProbe = true }");
  await activateDeferredPlugins(ctx, [{ id: "probe", name: probe }]);
  assert.equal((globalThis as { __lazydshProbe?: boolean }).__lazydshProbe, true);
});

test("schedule keeps its constructor and service dependencies when a row adds inject", async () => {
  const ctx = new Context();
  const { default: Schedule } = await import("@deepseek-ai/dsh-schedule");
  try {
    await activateDeferredPlugins(ctx, [
      { id: "schedule", name: "@deepseek-ai/dsh-schedule", inject: ["lazydshApp"] },
    ]);
    const runtime = ctx.registry.get(Schedule);
    assert.ok(runtime);
    assert.equal(runtime.Config, Schedule.Config);
    assert.deepEqual(
      Object.keys([...runtime.fibers][0].inject).sort(),
      [...Schedule.inject, "lazydshApp"].sort(),
    );
  } finally {
    await ctx.fiber.dispose();
  }
});

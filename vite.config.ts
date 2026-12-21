import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/cli.ts", "src/plugin.ts", "src/dsh-boot.ts"],
    platform: "node",
    deps: { alwaysBundle: ["@earendil-works/pi-tui"] },
    format: "esm",
    target: "node24",
    clean: true,
  },
  test: { include: ["test/**/*.test.ts"], testTimeout: 120_000 },
  fmt: {},
  lint: { options: { typeAware: true, typeCheck: true } },
});

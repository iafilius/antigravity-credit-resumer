const esbuild = require("esbuild");

const args = process.argv.slice(2);
const minify = args.includes("--minify");
const watch = args.includes("--watch");

async function main() {
  const sharedOptions = {
    bundle: true,
    format: "cjs",
    minify: minify,
    sourcemap: !minify,
    platform: "node",
    target: "node18",
  };

  const extCtx = await esbuild.context({
    ...sharedOptions,
    entryPoints: ["src/extension.ts"],
    outfile: "dist/extension.js",
    external: ["vscode"],
  });

  const sidecarCtx = await esbuild.context({
    ...sharedOptions,
    entryPoints: ["src/plugin/sidecar-main.ts"],
    outfile: "dist/plugin/sidecar.js",
  });

  const cliCtx = await esbuild.context({
    ...sharedOptions,
    entryPoints: ["src/plugin/cli.ts"],
    outfile: "dist/plugin/cli.js",
  });

  if (watch) {
    await Promise.all([extCtx.watch(), sidecarCtx.watch(), cliCtx.watch()]);
    console.log("watching...");
  } else {
    await Promise.all([extCtx.rebuild(), sidecarCtx.rebuild(), cliCtx.rebuild()]);
    await Promise.all([extCtx.dispose(), sidecarCtx.dispose(), cliCtx.dispose()]);
  }
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});

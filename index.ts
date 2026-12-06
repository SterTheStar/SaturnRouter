import { existsSync } from "node:fs";
import { join } from "node:path";

const root = import.meta.dir;
process.chdir(root);

if (process.argv.includes("--build")) {
  console.log("Building web client...");
  const build = Bun.spawn(["bun", "run", "build"], {
    cwd: `${root}/web`,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });

  const buildExitCode = await build.exited;
  if (buildExitCode !== 0) {
    console.error(`Frontend build failed with exit code ${buildExitCode}`);
    process.exit(buildExitCode);
  }
} else if (!existsSync(join(root, "web", "dist", "index.html"))) {
  console.warn("Frontend build not found. Starting API without the dashboard. Run 'bun run start --build' to build it.");
}

process.env.NODE_ENV = "production";
await import("./src/index");

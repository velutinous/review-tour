// Builds a small demo repository with a feature branch, collects it, and renders the example tour.
// Usage: node examples/build-demo.mjs   (prints the path of the generated HTML)
import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { makeRepo } from "../test/fixture.mjs";

const here = resolve(import.meta.dirname);
const scripts = resolve(here, "../skills/review-tour/scripts");
const dir = makeRepo();
execFileSync(process.execPath, [join(scripts, "collect.mjs")], { cwd: dir, stdio: "inherit" });
copyFileSync(join(here, "demo-tour.json"), join(dir, ".review-tour/tour.json"));
execFileSync(process.execPath, [join(scripts, "render.mjs")], { cwd: dir, stdio: "inherit" });

// Builds a throwaway git repo with a realistic feature branch, for tests and the demo.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

export function makeRepo() {
  const dir = join(mkdtempSync(join(tmpdir(), "rt-")), "acme-api");
  mkdirSync(dir);
  const g = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8" });
  const w = (p, s) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), s); };
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@example.com");
  g("config", "user.name", "t");
  g("config", "commit.gpgsign", "false");
  w("src/types.ts", "export type User = { id: string };\n");
  w("src/server.ts", "import { User } from './types';\nexport function handler(u: User) {\n  return u.id;\n}\n");
  w("src/old.ts", "export const legacy = 1;\n");
  w("src/name.ts", "export const n = 'a';\n");
  w("package.json", '{\n  "dependencies": {\n    "left-pad": "^1.0.0"\n  }\n}\n');
  w("package-lock.json", "{}\n");
  w("test/server.test.ts", "it('works', () => {});\n");
  g("add", "-A");
  g("commit", "-qm", "base");
  g("checkout", "-qb", "feature");
  w("src/types.ts", "export type User = { id: string; role: Role };\nexport type Role = 'admin' | 'user';\n");
  w("src/auth/session.ts", "import { User } from '../types';\nexport const secret = process.env.SESSION_SECRET;\n// TODO rotate\nexport const check = (u: User) => u.role === 'admin';\n");
  w("src/server.ts", "import { User } from './types';\nimport { check } from './auth/session';\nexport function handler(u: User) {\n  if (!check(u)) throw new Error('no');\n  return u.id;\n}\n");
  rmSync(join(dir, "src/old.ts"));
  renameSync(join(dir, "src/name.ts"), join(dir, "src/renamed.ts"));
  w("package.json", '{\n  "dependencies": {\n    "left-pad": "^1.3.0",\n    "jsonwebtoken": "^9.0.0"\n  }\n}\n');
  w("package-lock.json", '{"lockfileVersion": 3}\n');
  w("test/server.test.ts", "it.skip('works', () => {});\n");
  w("db/migrations/001_roles.sql", "ALTER TABLE users ADD COLUMN role text;\n");
  g("add", "-A");
  g("commit", "-qm", "Add roles");
  w("notes/untracked.md", "# scratch\n");
  return dir;
}


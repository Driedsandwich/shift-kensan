import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, expect, it } from "vitest";

const fixtures: string[] = [];
function temporaryDirectory() {
  const path = mkdtempSync(join(tmpdir(), "shift-kensan-"));
  fixtures.push(path);
  return path;
}

afterEach(() => {
  for (const path of fixtures.splice(0))
    rmSync(path, { recursive: true, force: true });
});

it("画面検証は確認済みの通常ファイルだけを配信・添付する", () => {
  for (const name of ["design", "onboarding", "polish", "ui"]) {
    const script = readFileSync(`scripts/verify-${name}.ts`, "utf8");
    expect(script, name).toMatch(/await readDistAsset\(/);
  }
  expect(readFileSync("scripts/verify-ui.ts", "utf8")).toMatch(
    /setInputFiles\(await checkedFile\(/,
  );
});

it("比較画像は確認済みの通常ファイルだけを読む", () => {
  const fixture = temporaryDirectory();
  for (const name of [
    "img2.png",
    "img3.png",
    "review-390.png",
    "result-390.png",
    "result-1280.png",
  ])
    writeFileSync(join(fixture, name), "");
  symlinkSync("missing.png", join(fixture, "img1.png"));

  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/compare-design.ts", fixture, fixture, fixture],
    { encoding: "utf8" },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("シンボリックリンク");
  expect(existsSync(join(fixture, "comparison.html"))).toBe(false);
  expect(readFileSync("scripts/compare-polish.ts", "utf8")).toMatch(
    /await readCheckedFile\(/,
  );
});

it("ビルドは公開用ディレクトリから確認済みの通常ファイルだけをコピーする", () => {
  const root = temporaryDirectory();
  const publicDirectory = join(root, "public");
  mkdirSync(publicDirectory);
  writeFileSync(
    join(root, "index.html"),
    "<!doctype html><title>公開見本</title>",
  );
  symlinkSync("missing.png", join(publicDirectory, "sample.png"));
  const result = spawnSync(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "build",
      root,
      "--config",
      "vite.config.ts",
    ],
    { encoding: "utf8" },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("シンボリックリンク");
});

it("文面のコピー検証は端末のクリップボード権限を付けずに行う", () => {
  for (const name of ["design", "onboarding", "polish", "ui"]) {
    const script = readFileSync(`scripts/verify-${name}.ts`, "utf8");
    expect(script, name).not.toMatch(/["']clipboard-(?:read|write)["']/);
  }
});

function sourceFixture() {
  const parent = temporaryDirectory();
  const root = join(parent, "fixture");
  mkdirSync(join(root, "scripts"), { recursive: true });
  const script = "scripts/package-source.py";
  writeFileSync(join(root, script), readFileSync(resolve(script)));
  const git = (...args: string[]) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
  };
  git("init", "-q");
  return {
    root,
    git,
    archive: join(parent, "shift-kensan-source.zip"),
    manifest: join(root, "SOURCE-MANIFEST.json"),
    pack: () =>
      spawnSync("python3", ["-B", "scripts/package-source.py"], {
        cwd: root,
        encoding: "utf8",
      }),
  };
}

it("配布用ZIPには追跡済みの通常ファイルと生成した一覧だけを入れる", () => {
  const { root, git, pack, archive, manifest } = sourceFixture();
  writeFileSync(join(root, ".gitignore"), ".env*\n.vercel/\n");
  writeFileSync(join(root, "tracked.txt"), "公開見本\n");
  writeFileSync(join(root, ".env.local"), "");
  mkdirSync(join(root, ".vercel"));
  writeFileSync(join(root, ".vercel", "settings.json"), "");
  writeFileSync(join(root, "local-notes.txt"), "");
  git("add", ".gitignore", "tracked.txt");

  const result = pack();
  expect(result.status, result.stderr).toBe(0);
  const list = spawnSync(
    "python3",
    [
      "-c",
      "import json,sys,zipfile; print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))",
      archive,
    ],
    { encoding: "utf8" },
  );
  expect(list.status, list.stderr).toBe(0);
  expect(JSON.parse(list.stdout).sort()).toEqual([
    "fixture/.gitignore",
    "fixture/SOURCE-MANIFEST.json",
    "fixture/tracked.txt",
  ]);
  const entries = JSON.parse(readFileSync(manifest, "utf8")).files;
  expect(entries.map((entry: { path: string }) => entry.path)).toEqual([
    ".gitignore",
    "tracked.txt",
  ]);
});

it("配布対象に秘密情報用の名前がある場合はZIPの作成を止める", () => {
  const { root, git, pack, archive, manifest } = sourceFixture();
  writeFileSync(join(root, "example.pem"), "");
  git("add", "example.pem");

  const result = pack();
  expect(result.status).toBe(1);
  expect(existsSync(archive)).toBe(false);
  expect(existsSync(manifest)).toBe(false);
});

it("配布対象に通常ファイル以外が登録されている場合はZIPの作成を止める", () => {
  const { root, git, pack, archive, manifest } = sourceFixture();
  symlinkSync("missing.txt", join(root, "reference.txt"));
  git("add", "reference.txt");

  const result = pack();
  expect(result.status).toBe(1);
  expect(existsSync(archive)).toBe(false);
  expect(existsSync(manifest)).toBe(false);
});

it("配布対象の親が通常のディレクトリでなければZIPの作成を止める", () => {
  const { root, git, pack, archive, manifest } = sourceFixture();
  const publicDirectory = join(root, "public");
  mkdirSync(publicDirectory);
  writeFileSync(join(publicDirectory, "example.txt"), "");
  git("add", "public/example.txt");
  rmSync(publicDirectory, { recursive: true });
  symlinkSync("missing-directory", publicDirectory, "dir");

  const result = pack();
  expect(result.status).toBe(1);
  expect(existsSync(archive)).toBe(false);
  expect(existsSync(manifest)).toBe(false);
});

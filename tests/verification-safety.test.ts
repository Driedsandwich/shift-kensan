import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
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

it.each([
  ["逆斜線", "集計\\見本.txt"],
  ["ドライブ名", "C:見本.txt"],
  ["C0制御文字", "集計\t見本.txt"],
  ["C1制御文字", "集計\u0085見本.txt"],
])(
  "配布用ZIPは互換性のない名前を拒む (%s)",
  (_label, name) => {
    const { root, git, pack, archive, manifest } = sourceFixture();
    writeFileSync(join(root, name), "公開見本");
    git("add", "--", name);
    expect(pack().status).toBe(1);
    expect(existsSync(archive)).toBe(false);
    expect(existsSync(manifest)).toBe(false);
  },
);

it("配布用ZIPは日本語と空白を含む通常の名前を保つ", () => {
  const { root, git, pack, archive } = sourceFixture();
  const name = "資料 集計.txt";
  writeFileSync(join(root, name), "公開見本");
  git("add", "--", name);
  const result = pack();
  expect(result.status, result.stderr).toBe(0);
  const contents = spawnSync(
    "python3",
    [
      "-c",
      "import sys, zipfile; print(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]).decode())",
      archive,
      `fixture/${name}`,
    ],
    { encoding: "utf8" },
  );
  expect(contents.status, contents.stderr).toBe(0);
  expect(contents.stdout.trimEnd()).toBe("公開見本");
});

it("配布用ZIPは格納先の名前にも同じ条件を適用する", () => {
  const { root, archive } = sourceFixture();
  const renamed = join(root, "..", "配布\t見本");
  renameSync(root, renamed);
  const result = spawnSync("python3", ["-B", "scripts/package-source.py"], {
    cwd: renamed,
    encoding: "utf8",
  });
  expect(result.status).toBe(1);
  expect(existsSync(archive)).toBe(false);
  expect(existsSync(join(renamed, "SOURCE-MANIFEST.json"))).toBe(false);
});

it("配布用ZIPは各名前の部品を確認する", () => {
  const result = spawnSync(
    "python3",
    [
      "-B",
      "-c",
      [
        "import runpy, sys",
        "check_name = runpy.run_path(sys.argv[1])['check_name']",
        "for name in sys.argv[2:]:",
        "    try:",
        "        check_name(name)",
        "    except ValueError:",
        "        continue",
        "    raise AssertionError(repr(name))",
      ].join("\n"),
      "scripts/package-source.py",
      "資料//集計.txt",
      "資料/./集計.txt",
      "資料/../集計.txt",
    ],
    { encoding: "utf8" },
  );
  expect(result.status, result.stderr).toBe(0);
});

function runEvaluation(root: string) {
  return spawnSync(
    process.execPath,
    [
      "--import",
      resolve("node_modules/tsx/dist/loader.mjs"),
      resolve("eval/run.ts"),
    ],
    { cwd: root, encoding: "utf8" },
  );
}

it.each(["output", "parent"])("評価結果の出力を通常のファイルに限定する (%s)", (part) => {
  const root = temporaryDirectory();
  const parent = join(root, "verification");
  if (part === "output") mkdirSync(parent);
  symlinkSync(
    join(root, "missing", part),
    part === "output" ? join(parent, "evaluation-mock.json") : parent,
  );

  const result = runEvaluation(root);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("シンボリックリンク");
  expect(existsSync(join(root, "missing"))).toBe(false);
});

it("評価結果を通常の出力先に生成して更新する", () => {
  const root = temporaryDirectory();
  const output = join(root, "verification", "evaluation-mock.json");
  const first = runEvaluation(root);
  expect(first.status, first.stderr).toBe(0);
  const report = JSON.parse(readFileSync(output, "utf8"));
  expect(report.mode).toBe("mock");
  expect(report.calculation.passed).toBe(report.calculation.total);
  expect(report.extraction.casesPassed).toBe(report.extraction.casesTotal);
  writeFileSync(output, "以前の出力");
  const second = runEvaluation(root);
  expect(second.status, second.stderr).toBe(0);
  expect(JSON.parse(readFileSync(output, "utf8")).calculation).toEqual(
    report.calculation,
  );
});

function sourceArchiveFixture() {
  const root = temporaryDirectory();
  const script = join(root, "scripts", "archive-sources.py");
  const directory = join(root, "docs", "sources");
  mkdirSync(join(root, "scripts"));
  mkdirSync(directory, { recursive: true });
  writeFileSync(script, readFileSync("scripts/archive-sources.py"));
  return {
    root,
    directory,
    manifest: join(directory, "manifest.json"),
    run: () =>
      spawnSync(
        "python3",
        [
          "-B",
          "-c",
          "import io, runpy, sys, urllib.request; urllib.request.urlopen = lambda *args, **opts: io.BytesIO(b'fixture'); runpy.run_path(sys.argv[1], run_name='__main__')",
          script,
        ],
        { cwd: root, encoding: "utf8", env: { ...process.env, PYTHONPATH: resolve("scripts") } },
      ),
  };
}

it("一次資料の一覧を通常のファイルに限定する", () => {
  const { root, manifest, run } = sourceArchiveFixture();
  symlinkSync(join(root, "missing", "manifest.json"), manifest);
  const result = run();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("シンボリックリンク");
  expect(existsSync(join(root, "missing"))).toBe(false);
});

it("一次資料と一覧を通常の出力先に保存する", () => {
  const { directory, manifest, run } = sourceArchiveFixture();
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  const entries = JSON.parse(readFileSync(manifest, "utf8"));
  expect(entries).toHaveLength(11);
  for (const entry of entries) {
    expect(entry.bytes).toBe(7);
    expect(readFileSync(join(directory, entry.file), "utf8")).toBe("fixture");
  }
});

import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, parse, relative, resolve, sep } from "node:path";

function insideRelative(root: string, path: string) {
  const suffix = relative(root, path);
  if (isAbsolute(suffix) || suffix.split(sep)[0] === "..")
    throw new Error("読み取り対象は指定されたディレクトリ内に置いてください。");
  return suffix;
}

async function checkedPath(path: string, root: string) {
  const suffix = insideRelative(root, path);
  let current = root;
  let info = await lstat(current);
  if (!info.isDirectory())
    throw new Error("読み取り元には通常のディレクトリを指定してください。");
  for (const part of suffix ? suffix.split(sep) : []) {
    current = join(current, part);
    info = await lstat(current);
    if (info.isSymbolicLink())
      throw new Error(`シンボリックリンクは読み取れません。 ${current}`);
    if (!info.isDirectory() && !info.isFile())
      throw new Error(
        `読み取れるのは通常ファイルとディレクトリです。 ${current}`,
      );
  }
  insideRelative(await realpath(root), await realpath(path));
  return info;
}

export async function checkedFile(
  path: string,
  root = parse(resolve(path)).root,
) {
  const target = resolve(path);
  if (!(await checkedPath(target, resolve(root))).isFile())
    throw new Error(`読み取れるのは通常ファイルです。 ${target}`);
  return target;
}

export async function readCheckedFile(path: string, root?: string) {
  const target = await checkedFile(path, root);
  const file = await open(
    target,
    constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
  );
  try {
    if (!(await file.stat()).isFile())
      throw new Error(`読み取れるのは通常ファイルです。 ${target}`);
    return await file.readFile();
  } finally {
    await file.close();
  }
}

export async function readDistAsset(path: string, repoRoot: string) {
  const target = (await checkedPath(path, repoRoot)).isDirectory()
    ? join(path, "index.html")
    : path;
  return { target, data: await readCheckedFile(target, repoRoot) };
}

export async function checkPublicTree(directory: string, repoRoot: string) {
  const info = await checkedPath(directory, repoRoot).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    },
  );
  if (!info) return;
  if (!info.isDirectory())
    throw new Error("公開用のファイルは通常のディレクトリに置いてください。");
  async function checkEntries(parent: string) {
    for (const name of await readdir(parent)) {
      const path = join(parent, name);
      if ((await checkedPath(path, repoRoot)).isDirectory())
        await checkEntries(path);
    }
  }
  await checkEntries(directory);
}

import { Children, isValidElement, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { InputPanel } from "../src/components/InputPanel";

const setState = vi.hoisted(() => vi.fn());
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => [
    typeof initial === "function" ? initial() : initial,
    setState,
  ],
}));

afterEach(() => {
  setState.mockClear();
  vi.unstubAllGlobals();
});

type InputProps = {
  children?: ReactNode;
  type?: string;
  onChange?: (event: { target: { files: File[]; value: string } }) => void;
};

function photoInput(tree: ReactNode): InputProps | undefined {
  for (const child of Children.toArray(tree)) {
    if (!isValidElement<InputProps>(child)) continue;
    if (child.type === "input" && child.props.type === "file")
      return child.props;
    const result = photoInput(child.props.children);
    if (result) return result;
  }
}

async function selectPhoto(file: File) {
  const tree = InputPanel({
    busy: false,
    provider: "mock",
    error: "",
    onExtract: vi.fn(),
    onManual: vi.fn(),
  });
  photoInput(tree)!.onChange!({ target: { files: [file], value: "" } });
  await vi.waitFor(() => expect(setState).toHaveBeenLastCalledWith(false));
}

const png = (width: number, height: number) => {
  const header = Buffer.from(
    "89504e470d0a1a0a0000000d494844520000000000000000080200000000000000",
    "hex",
  );
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return header;
};

it.each([
  ["PNG", "image/png", png(6001, 4000)],
  ["JPEG", "image/jpeg", Buffer.from("ffd8ffc0000b081770177001011100", "hex")],
  [
    "WebP",
    "image/webp",
    Buffer.from("5249464612000000574542505650384c050000002f6f173b0500", "hex"),
  ],
])(
  "%sは画素数の上限を超えると復号前に知らせる",
  async (_name, type, header) => {
    const decode = vi.fn().mockRejectedValue(new Error("復号器の代役"));
    vi.stubGlobal("createImageBitmap", decode);
    await selectPhoto(new File([Uint8Array.from(header)], "example", { type }));
    expect(decode).not.toHaveBeenCalled();
    expect(setState).toHaveBeenCalledWith(expect.stringContaining("画素"));
  },
);

it("縦横いずれかが上限を超える写真は復号前に知らせる", async () => {
  const decode = vi.fn().mockRejectedValue(new Error("復号器の代役"));
  vi.stubGlobal("createImageBitmap", decode);
  await selectPhoto(
    new File([Uint8Array.from(png(8193, 1))], "example.png", {
      type: "image/png",
    }),
  );
  expect(decode).not.toHaveBeenCalled();
  expect(setState).toHaveBeenCalledWith(expect.stringContaining("8192"));
});

it("寸法を確認できない写真は復号前に知らせる", async () => {
  const decode = vi.fn().mockRejectedValue(new Error("復号器の代役"));
  vi.stubGlobal("createImageBitmap", decode);
  await selectPhoto(
    new File(["incomplete"], "example.png", { type: "image/png" }),
  );
  expect(decode).not.toHaveBeenCalled();
  expect(setState).toHaveBeenCalledWith(expect.stringContaining("寸法"));
});

it("上限内の写真は確認後に縮小できる", async () => {
  const close = vi.fn();
  const decode = vi
    .fn()
    .mockResolvedValue({ width: 3000, height: 2000, close });
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ fillRect: vi.fn(), drawImage: vi.fn() }),
    toDataURL: () => "data:image/jpeg;base64,fixture",
  };
  vi.stubGlobal("createImageBitmap", decode);
  vi.stubGlobal("document", { createElement: () => canvas });
  await selectPhoto(
    new File([Uint8Array.from(png(3000, 2000))], "example.png", {
      type: "image/png",
    }),
  );
  expect(decode).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  expect([canvas.width, canvas.height]).toEqual([1800, 1200]);
});

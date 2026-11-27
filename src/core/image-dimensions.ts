type Dimensions = { width: number; height: number };

const JPEG_HEADER_LIMIT = 1024 * 1024;
const JPEG_FRAME_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

function pngDimensions(data: DataView): Dimensions | undefined {
  if (
    data.byteLength < 33 ||
    data.getUint32(0) !== 0x89504e47 ||
    data.getUint32(4) !== 0x0d0a1a0a ||
    data.getUint32(8) !== 13 ||
    data.getUint32(12) !== 0x49484452
  )
    return;
  return { width: data.getUint32(16), height: data.getUint32(20) };
}

function jpegDimensions(data: DataView): Dimensions | undefined {
  if (data.byteLength < 2 || data.getUint16(0) !== 0xffd8) return;
  let offset = 2;
  while (offset < data.byteLength && data.getUint8(offset) === 0xff) {
    while (offset < data.byteLength && data.getUint8(offset) === 0xff) offset++;
    if (offset === data.byteLength) return;
    const marker = data.getUint8(offset++);
    if (marker === 1) continue;
    if (marker < 0xc0 || (marker >= 0xd0 && marker <= 0xda)) return;
    if (offset + 2 > data.byteLength) return;
    const length = data.getUint16(offset);
    if (length < 2 || offset + length > data.byteLength) return;
    if (JPEG_FRAME_MARKERS.has(marker)) {
      if (length < 11 || length !== 8 + 3 * data.getUint8(offset + 7)) return;
      return {
        width: data.getUint16(offset + 5),
        height: data.getUint16(offset + 3),
      };
    }
    offset += length;
  }
}

function tagAt(data: DataView, offset: number) {
  return String.fromCharCode(
    data.getUint8(offset),
    data.getUint8(offset + 1),
    data.getUint8(offset + 2),
    data.getUint8(offset + 3),
  );
}

function uint24(data: DataView, offset: number) {
  return data.getUint16(offset, true) + 65536 * data.getUint8(offset + 2);
}

function webpChunk(data: DataView, offset: number, limit: number) {
  const start = offset + 8;
  if (start > limit) return;
  const size = data.getUint32(offset + 4, true);
  const end = start + size;
  const next = end + (size % 2);
  if (next > limit) return;
  return { tag: tagAt(data, offset), start, size, end, next };
}

function webpBitstream(
  data: DataView,
  {
    tag,
    start,
    size,
  }: {
    tag: string;
    start: number;
    size: number;
  },
): Dimensions | undefined {
  if (tag === "VP8L" && size >= 5 && data.getUint8(start) === 0x2f) {
    const bits = data.getUint32(start + 1, true);
    if (bits >>> 29) return;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (
    tag === "VP8 " &&
    size >= 10 &&
    !(data.getUint8(start) & 1) &&
    data.getUint8(start + 3) === 0x9d &&
    data.getUint16(start + 4) === 0x012a
  ) {
    return {
      width: data.getUint16(start + 6, true) & 0x3fff,
      height: data.getUint16(start + 8, true) & 0x3fff,
    };
  }
}

function sameSize(a: Dimensions, b: Dimensions) {
  return a.width === b.width && a.height === b.height;
}

function validWebpFrame(
  data: DataView,
  start: number,
  end: number,
  canvas: Dimensions,
) {
  if (end - start < 16) return false;
  const size = {
    width: 1 + uint24(data, start + 6),
    height: 1 + uint24(data, start + 9),
  };
  if (
    uint24(data, start) * 2 + size.width > canvas.width ||
    uint24(data, start + 3) * 2 + size.height > canvas.height
  )
    return false;
  let foundImage = false;
  for (let offset = start + 16; offset < end;) {
    const chunk = webpChunk(data, offset, end);
    if (!chunk) return false;
    if (chunk.tag === "VP8 " || chunk.tag === "VP8L") {
      const image = webpBitstream(data, chunk);
      if (foundImage || !image || !sameSize(size, image)) return false;
      foundImage = true;
    }
    offset = chunk.next;
  }
  return foundImage;
}

function webpDimensions(data: DataView): Dimensions | undefined {
  const end = data.byteLength;
  if (
    end < 12 ||
    tagAt(data, 0) !== "RIFF" ||
    tagAt(data, 8) !== "WEBP" ||
    data.getUint32(4, true) + 8 !== end
  )
    return;
  let canvas: Dimensions | undefined;
  let image: Dimensions | undefined;
  let animated = false;
  let foundFrame = false;
  for (let offset = 12; offset < end;) {
    const chunk = webpChunk(data, offset, end);
    if (!chunk) return;
    if (chunk.tag === "VP8X") {
      if (offset !== 12 || chunk.size !== 10) return;
      animated = Boolean(data.getUint8(chunk.start) & 0x02);
      canvas = {
        width: 1 + uint24(data, chunk.start + 4),
        height: 1 + uint24(data, chunk.start + 7),
      };
    } else if (chunk.tag === "ANMF") {
      if (
        !canvas ||
        !animated ||
        !validWebpFrame(data, chunk.start, chunk.end, canvas)
      )
        return;
      foundFrame = true;
    } else if (chunk.tag === "VP8 " || chunk.tag === "VP8L") {
      if (animated || image) return;
      image = webpBitstream(data, chunk);
      if (!image || (canvas && !sameSize(canvas, image))) return;
    }
    offset = chunk.next;
  }
  return animated ? (foundFrame ? canvas : undefined) : image;
}

export async function photoDimensions(
  file: File,
): Promise<Dimensions | undefined> {
  if (file.type === "image/png")
    return pngDimensions(new DataView(await file.slice(0, 33).arrayBuffer()));
  if (file.type === "image/jpeg")
    return jpegDimensions(
      new DataView(await file.slice(0, JPEG_HEADER_LIMIT).arrayBuffer()),
    );
  if (file.type === "image/webp")
    return webpDimensions(new DataView(await file.arrayBuffer()));
}

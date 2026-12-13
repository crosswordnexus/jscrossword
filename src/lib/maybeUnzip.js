import { unzipSync, strFromU8 } from "fflate";

const MAX_UNZIPPED_BYTES = 20 * 1024 * 1024; // 20 MB

/** unzip if needed and return decoded text */
export function maybeUnzipText(data) {
  if (!(data instanceof Uint8Array)) {
    throw new Error("Parser expects Uint8Array input");
  }

  // detect PK (zip signature)
  if (data[0] === 0x50 && data[1] === 0x4b) {
    let totalSize = 0;
    const files = unzipSync(data, {
      filter(file) {
        if (file.originalSize > MAX_UNZIPPED_BYTES) {
          throw new Error("ZIP entry exceeds maximum allowed size");
        }
        totalSize += file.originalSize;
        if (totalSize > MAX_UNZIPPED_BYTES) {
          throw new Error("ZIP archive exceeds maximum allowed decompressed size");
        }
        return true;
      }
    }); // returns an object { filename: Uint8Array }
    const names = Object.keys(files);

    if (names.length === 0) {
      throw new Error("ZIP archive has no files");
    }

    const firstFile = names[0];
    if (files[firstFile].byteLength > MAX_UNZIPPED_BYTES) {
      throw new Error("Decompressed ZIP entry exceeds maximum allowed size");
    }
    return strFromU8(files[firstFile]);
  }

  // otherwise assume it's already UTF-8 text
  return new TextDecoder("utf-8").decode(data);
}

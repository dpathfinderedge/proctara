import { expect, test } from "vitest";
import { scanImage } from "../src/files/scanner.js";
test("ClamAV accepts benign content and rejects the EICAR test signature", async () => {
  await expect(
    scanImage(Buffer.from("ordinary test content"), "127.0.0.1", 3310),
  ).resolves.toBeUndefined();
  // Standard harmless antivirus test string; never a live malware sample.
  const sample = [
    "X5O!P%@AP[4\\PZX54(P^)7CC)7}",
    "$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*",
  ].join("");
  await expect(
    scanImage(Buffer.from(sample), "127.0.0.1", 3310),
  ).rejects.toThrow("Unsafe file");
}, 30000);

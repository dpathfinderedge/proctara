import { createServer } from "node:net";
import { expect, test } from "vitest";
import { scanImage } from "../src/files/scanner.js";

test("scanner streams bytes and accepts only an explicit clean verdict", async () => {
  for (const verdict of [
    "stream: OK\0",
    "stream: Eicar-Test-Signature FOUND\0",
    "stream: error ERROR\0",
  ]) {
    const chunks: Buffer[] = [];
    const server = createServer((socket) => {
      socket.on("data", (chunk) => {
        chunks.push(Buffer.from(chunk));
        if (Buffer.concat(chunks).length >= 21) socket.end(verdict);
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string")
      throw Error("Missing scanner port");
    try {
      const result = scanImage(Buffer.from("test"), "127.0.0.1", address.port);
      if (verdict === "stream: OK\0")
        await expect(result).resolves.toBeUndefined();
      else await expect(result).rejects.toThrow();
      const wire = Buffer.concat(chunks);
      expect(wire.subarray(0, 10).toString()).toBe("zINSTREAM\0");
      expect(wire.readUInt32BE(10)).toBe(4);
      expect(wire.subarray(14, 18).toString()).toBe("test");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
});

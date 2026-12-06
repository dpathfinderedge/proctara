import { createConnection } from "node:net";

/** Fail closed on scanner downtime, unknown replies and stream limits. */
export async function scanImage(
  data: Buffer,
  host: string,
  port: number,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const socket = createConnection({ host, port });
    let reply = "";
    let settled = false;
    function finish(error?: Error) {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error);
      else resolve();
    }
    socket.setTimeout(15000, () => finish(new Error("Scanner timed out")));
    socket.on("error", () => finish(new Error("Scanner unavailable")));
    socket.on("end", () =>
      finish(new Error("Scanner closed before a verdict")),
    );
    socket.on("data", (chunk) => {
      reply += chunk.toString("utf8");
      if (reply.length > 1024)
        return finish(new Error("Invalid scanner response"));
      if (!reply.includes("\0")) return;
      if (reply === "stream: OK\0") finish();
      else
        finish(
          new Error(
            reply.includes(" FOUND")
              ? "Unsafe file"
              : "Scanner could not validate file",
          ),
        );
    });
    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      const size = Buffer.alloc(4);
      size.writeUInt32BE(data.length);
      socket.write(size);
      socket.write(data);
      socket.write(Buffer.alloc(4));
    });
  });
}

// Loopback test boundary only. Exercise real API authorization, signed requests,
// worker reads, scanning, transformations and attachment through the browser.
import process from "node:process";
import { URL } from "node:url";
import { Buffer } from "node:buffer";
import { createServer } from "node:http";
if (process.env.APP_ENV !== "test") throw Error("Test only");
const objects = new Map();
createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "http://127.0.0.1:3100");
  res.setHeader("Access-Control-Allow-Methods", "PUT,GET,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  const { pathname, searchParams } = new URL(req.url, "http://127.0.0.1");
  if (pathname === "/ready" || req.method === "OPTIONS") {
    res.end();
    return;
  }
  if (
    (!/^\/exam-test\/(quarantine|validated)\/[a-f0-9-]{36}$/.test(pathname) &&
      !/^\/exam-test\/reports\/[a-f0-9-]{36}\/[a-f0-9-]{36}\/[123]\/proctara-(audit|performance)\.(csv|xlsx|pdf)$/.test(
        pathname,
      )) ||
    !(req.headers.authorization || searchParams.has("X-Amz-Signature"))
  ) {
    res.writeHead(403).end();
    return;
  }
  if (req.method === "PUT") {
    const parts = [];
    let size = 0;
    for await (const data of req) {
      size += data.length;
      if (size > 5242880) {
        res.writeHead(413).end();
        return;
      }
      parts.push(data);
    }
    objects.set(pathname, Buffer.concat(parts));
    res.end();
    return;
  }
  if (req.method === "DELETE") {
    objects.delete(pathname);
    res.writeHead(204).end();
    return;
  }
  const body = objects.get(pathname);
  if (!body) {
    res.writeHead(404).end();
    return;
  }
  res
    .writeHead(200, {
      "Content-Length": body.length,
      "Content-Type": pathname.endsWith(".csv")
        ? "text/csv"
        : pathname.endsWith(".pdf")
          ? "application/pdf"
          : pathname.endsWith(".xlsx")
            ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            : "image/png",
      ...(searchParams.get("response-content-disposition") === "attachment"
        ? { "Content-Disposition": "attachment" }
        : {}),
      "Cache-Control": "private, no-store",
    })
    .end(body);
}).listen(4199, "127.0.0.1");

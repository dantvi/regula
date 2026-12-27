import https from "node:https";
import tls from "node:tls";
import { AV_INTERMEDIATE_CERTIFICATE } from "./certificate";

const TIMEOUT_MS = 30_000;
const MAX_BYTES = 20 * 1024 * 1024;

const agent = new https.Agent({
  ca: [...tls.rootCertificates, AV_INTERMEDIATE_CERTIFICATE],
});

/** Fetches a page from www.av.se. Other hosts and redirects are refused. */
export function fetchPage(url: string): Promise<string> {
  const { protocol, host } = new URL(url);
  if (protocol !== "https:" || host !== "www.av.se") {
    return Promise.reject(new Error(`Refusing to fetch ${url}`));
  }

  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        agent,
        headers: { "User-Agent": "regulation-importer/1.0" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`GET ${url} gave status ${res.statusCode}`));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BYTES) {
            req.destroy(new Error(`GET ${url} is larger than expected`));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
  });
}

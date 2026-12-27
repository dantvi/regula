import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { test } from "node:test";
import tls from "node:tls";
import { AV_INTERMEDIATE_CERTIFICATE } from "../src/certificate";
import { fetchPage } from "../src/fetch";

test("only fetches from www.av.se over https", async () => {
  for (const url of [
    "http://www.av.se/",
    "https://example.com/",
    "https://www.av.se.example.com/",
    "https://www.av.se:8443/",
  ]) {
    await assert.rejects(fetchPage(url), /Refusing to fetch/);
  }
});

test("the bundled certificate is issued by a root that Node trusts", () => {
  const intermediate = new X509Certificate(AV_INTERMEDIATE_CERTIFICATE);
  const root = tls.rootCertificates
    .map((pem) => new X509Certificate(pem))
    .find((cert) => intermediate.checkIssued(cert));
  assert.ok(root);
  assert.ok(intermediate.verify(root.publicKey));
});

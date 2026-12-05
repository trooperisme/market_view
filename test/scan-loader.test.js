import test from "node:test";
import assert from "node:assert/strict";
import { requestMarketScan } from "../public/scan-loader.js";

test("reads a scan on browsers without async iteration on ReadableStream", async (t) => {
  const iterator = Object.getOwnPropertyDescriptor(ReadableStream.prototype, Symbol.asyncIterator);
  delete ReadableStream.prototype[Symbol.asyncIterator];
  t.after(() => Object.defineProperty(ReadableStream.prototype, Symbol.asyncIterator, iterator));

  const encoder = new TextEncoder();
  const progressLine = '{"type":"progress","percent":42,"message":"Đang quét';
  const eventStart = encoder.encode(progressLine);
  const split = progressLine.indexOf("Đ") + 1;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(eventStart.slice(0, split));
      controller.enqueue(eventStart.slice(split));
      controller.enqueue(encoder.encode('"}\n{"type":"result","result":{"report":"A new read"}}'));
      controller.close();
    },
  });
  t.mock.method(globalThis, "fetch", async () => new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson" },
  }));

  const progress = [];
  assert.deepEqual(await requestMarketScan((...event) => progress.push(event)), { report: "A new read" });
  assert.deepEqual(progress, [[42, "Đang quét"]]);
});

test("surfaces a scan error sent in the progress stream", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(
    '{"type":"error","message":"Source unavailable"}\n',
    { headers: { "Content-Type": "application/x-ndjson" } },
  ));

  await assert.rejects(requestMarketScan(() => {}), /Source unavailable/);
});

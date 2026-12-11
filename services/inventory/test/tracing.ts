import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace";
import { startTracing } from "../src/tracing";

// Test files share one process, and tracing can only be registered once in it.
export const spans = new InMemorySpanExporter();
startTracing(new SimpleSpanProcessor({ exporter: spans }), "test");

export const traceId = "0af7651916cd43dd8448eb211c80319c";
export const parentId = "b7ad6b7169203331";
export const traceparent = `00-${traceId}-${parentId}-01`;

export function finishedSpan(name: string) {
  const span = spans.getFinishedSpans().find((span) => span.name === name);
  if (!span) throw new Error(`no finished span named ${name}`);
  return span;
}

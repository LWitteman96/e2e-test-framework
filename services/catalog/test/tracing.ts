import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace";
import { setupTracing } from "../src/tracing";

// Tracing is global, so all test files share this one setup.
export const spans = new InMemorySpanExporter();
setupTracing(new SimpleSpanProcessor({ exporter: spans }), "test");

export const span = (name: string) => {
  const found = spans.getFinishedSpans().filter((span) => span.name === name);
  if (found.length !== 1) throw new Error(`${found.length} spans named ${name}`);
  return found[0]!;
};

export const traceId = "0af7651916cd43dd8448eb211c80319c";
export const parentId = "b7ad6b7169203331";
export const traceparent = `00-${traceId}-${parentId}-01`;

import {
  type Context,
  context,
  propagation,
  ROOT_CONTEXT,
  type Span,
  type SpanOptions,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import {
  BatchSpanProcessor,
  type SpanProcessor,
  TracerProvider,
} from "@opentelemetry/sdk-trace";

/** Until setupTracing has run, this tracer makes no spans. */
export const tracer = trace.getTracer("catalog");

export function setupTracing(processor: SpanProcessor, version: string) {
  const provider = new TracerProvider({
    resource: resourceFromAttributes({
      "service.name": "catalog",
      "service.version": version,
    }),
    spanProcessors: [processor],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  trace.setGlobalTracerProvider(provider);
  return provider;
}

export function exportTo(endpoint: string) {
  // This exporter version doesn't read OTEL_EXPORTER_OTLP_ENDPOINT itself.
  const exporter = new OTLPTraceExporter({ url: `${endpoint}/v1/traces` });
  return new BatchSpanProcessor({ exporter, scheduledDelayMillis: 500 });
}

export function fail(span: Span, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof Error) span.recordException(error);
  span.setStatus({ code: SpanStatusCode.ERROR, message });
}

/** Runs fn in a new active span, which fails when fn throws. */
export function inSpan<T>(
  name: string,
  options: SpanOptions,
  fn: (span: Span) => Promise<T>,
  parent: Context = context.active(),
): Promise<T> {
  return tracer.startActiveSpan(name, options, parent, async (span) => {
    try {
      return await fn(span);
    } catch (error) {
      fail(span, error);
      throw error;
    } finally {
      span.end();
    }
  });
}

/** The trace context in incoming headers, or a new trace when there is none. */
export function contextFrom(headers: Record<string, string>) {
  return propagation.extract(ROOT_CONTEXT, headers);
}

/** Headers that carry the active trace context to the next service. */
export function traceHeaders() {
  const headers: Record<string, string> = {};
  propagation.inject(context.active(), headers);
  return headers;
}

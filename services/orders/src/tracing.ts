import { context, propagation, SpanStatusCode, trace, type Span } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchSpanProcessor, TracerProvider, type SpanProcessor } from "@opentelemetry/sdk-trace";

export const tracer = trace.getTracer("orders");

/** Until this runs, spans do nothing and no trace context is passed on. */
export function startTracing(spanProcessor: SpanProcessor, version: string) {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ "service.name": "orders", "service.version": version }),
    spanProcessors: [spanProcessor],
  });
  trace.setGlobalTracerProvider(provider);
  return provider;
}

export function exportTo(endpoint: string) {
  // This exporter version doesn't read OTEL_EXPORTER_OTLP_ENDPOINT itself.
  const exporter = new OTLPTraceExporter({ url: `${endpoint}/v1/traces` });
  return new BatchSpanProcessor({ exporter, scheduledDelayMillis: 500 });
}

export function messagingAttributes(topic: string, key: string | undefined) {
  return { "messaging.system": "kafka", "messaging.destination.name": topic, "messaging.kafka.message.key": key };
}

export function failSpan(span: Span, error: unknown) {
  if (error instanceof Error) span.recordException(error);
  span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) });
}

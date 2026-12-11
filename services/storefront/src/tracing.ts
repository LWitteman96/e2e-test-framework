import {
  context,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
  type Span,
  type TextMapGetter,
  type TextMapSetter,
} from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import type { MiddlewareHandler } from "hono";
import { routePath } from "hono/route";

// Until a provider is registered this tracer does nothing, so without tracing the service works as before.
const tracer = trace.getTracer("storefront");

/** Sends spans to the collector, if there is one. Returns the provider to shut down on exit. */
export function startTracing(endpoint: string | undefined, version: string): TracerProvider | undefined {
  if (!endpoint) return undefined;
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ "service.name": "storefront", "service.version": version }),
    spanProcessors: [
      new BatchSpanProcessor({
        // This exporter version doesn't read OTEL_EXPORTER_OTLP_ENDPOINT itself.
        exporter: new OTLPTraceExporter({ url: `${endpoint}/v1/traces` }),
        scheduledDelayMillis: 500,
      }),
    ],
  });
  registerTracing(provider);
  return provider;
}

export function registerTracing(provider: TracerProvider) {
  // Without a context manager the active span is lost across `await`, and nothing is passed on.
  context.setGlobalContextManager(new AsyncLocalStorageContextManager());
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  trace.setGlobalTracerProvider(provider);
}

const headerGetter: TextMapGetter<Headers> = {
  get: (headers, key) => headers.get(key) ?? undefined,
  keys: (headers) => [...headers.keys()],
};
const headerSetter: TextMapSetter<Headers> = {
  set: (headers, key, value) => headers.set(key, value),
};

/** A server span for each request, continuing the trace in its `traceparent` header. */
export const traceRequests: MiddlewareHandler = async (c, next) => {
  if (c.req.path === "/health" || c.req.path === "/ready") return next();

  // The last matched route is this middleware itself when no route handles the request.
  const route = routePath(c, -1) === routePath(c) ? undefined : routePath(c, -1);
  const parent = propagation.extract(context.active(), c.req.raw.headers, headerGetter);
  const name = route ? `${c.req.method} ${route}` : c.req.method;
  const attributes = { "http.request.method": c.req.method, "http.route": route };

  await tracer.startActiveSpan(name, { kind: SpanKind.SERVER, attributes }, parent, async (span) => {
    try {
      await next();
      span.setAttribute("http.response.status_code", c.res.status);
      if (c.error) span.recordException(c.error);
      if (c.res.status >= 500) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: c.error?.message ?? `Answered ${c.res.status}` });
      }
    } finally {
      span.end();
    }
  });
};

/**
 * Calls another service in a client span, passing the trace on in `traceparent`.
 * `name` is the other service's method and route, such as `GET /orders/:id`.
 */
export function traceCall<T>(
  service: string,
  name: string,
  call: (headers: Headers, span: Span) => Promise<T>,
): Promise<T> {
  const [method] = name.split(" ");
  const attributes = { "server.address": service, "http.request.method": method };
  return tracer.startActiveSpan(name, { kind: SpanKind.CLIENT, attributes }, async (span) => {
    try {
      const headers = new Headers();
      propagation.inject(context.active(), headers, headerSetter);
      return await call(headers, span);
    } catch (error) {
      span.recordException(error as Error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: (error as Error).message });
      throw error;
    } finally {
      span.end();
    }
  });
}


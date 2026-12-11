export type Config = {
  port: number;
  version: string;
  catalogUrl: string;
  ordersUrl: string;
  otlpEndpoint: string | undefined;
};

export function readConfig(env: Record<string, string | undefined>): Config {
  return {
    port: Number(env.PORT || 3000),
    version: env.VERSION || "dev",
    catalogUrl: required(env, "CATALOG_URL"),
    ordersUrl: required(env, "ORDERS_URL"),
    otlpEndpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT || undefined,
  };
}

function required(env: Record<string, string | undefined>, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required environment variable ${name}`);
    process.exit(1);
  }
  return value;
}

export const config = {
  port: Number(process.env.PORT || 3001),
  version: process.env.VERSION || "dev",
  databaseUrl: required("DATABASE_URL"),
  kafkaBrokers: required("KAFKA_BROKERS").split(","),
  redisUrl: required("REDIS_URL"),
  inventoryUrl: required("INVENTORY_URL"),
  otlpEndpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
};

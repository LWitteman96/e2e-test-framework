import { test as base } from "@playwright/test";

const hex = (bytes: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("hex");

/**
 * Every request a test makes carries the same trace id, so the services' spans
 * for one test form one trace. The run's record finds it by the annotation.
 */
export const test = base.extend<{ traceparent: string }>({
  traceparent: async ({}, use, testInfo) => {
    const traceId = hex(16);
    testInfo.annotations.push({ type: "traceId", description: traceId });
    await use(`00-${traceId}-${hex(8)}-01`);
  },
  extraHTTPHeaders: async ({ traceparent }, use) => {
    await use({ traceparent });
  },
});

export { expect } from "@playwright/test";

import { expect, test } from "bun:test";
import { readConfig } from "../src/config";

const urls = { CATALOG_URL: "http://catalog", ORDERS_URL: "http://orders" };

test("uses the default port and version", () => {
  expect(readConfig(urls)).toEqual({
    port: 3000,
    version: "dev",
    catalogUrl: "http://catalog",
    ordersUrl: "http://orders",
    otlpEndpoint: undefined,
  });
});

test.each(["CATALOG_URL", "ORDERS_URL"])("names %s when it is missing", (name) => {
  expect(() => readConfig({ ...urls, [name]: undefined })).toThrow(name);
});

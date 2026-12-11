// Writes the record of one test run: what triggered it, exactly which build of
// each service ran, and how every test went.
//
//   bun record-run.ts <playwright json report> <kube context> <namespace> <output file>
//
// It reads GitHub's environment variables when it runs in Actions.
import { $ } from "bun";

const [reportFile, context, namespace, outputFile] = process.argv.slice(2);
if (!outputFile) throw new Error("Usage: bun record-run.ts <report> <context> <namespace> <output>");

const SERVICES = ["storefront", "catalog", "orders", "inventory"];

type Spec = {
  title: string;
  file: string;
  tests: {
    annotations: { type: string; description?: string }[];
    results: { status: string; duration: number; errors: { message?: string }[]; annotations?: { type: string; description?: string }[] }[];
  }[];
};
type Suite = { specs: Spec[]; suites?: Suite[] };
type Report = { stats: { startTime: string; duration: number }; suites: Suite[] };

const report: Report = await Bun.file(reportFile).json();

const specs = (suites: Suite[]): Spec[] => suites.flatMap((suite) => [...suite.specs, ...specs(suite.suites ?? [])]);

const spans = await collectSpans();

const tests = specs(report.suites).map((spec) => {
  const result = spec.tests[0]?.results.at(-1);
  const annotations = [...(spec.tests[0]?.annotations ?? []), ...(result?.annotations ?? [])];
  const traceId = annotations.find((annotation) => annotation.type === "traceId")?.description ?? null;
  const error = result?.errors[0]?.message?.replace(/\x1b\[[0-9;]*m/g, "").split("\n")[0];
  return {
    title: spec.title,
    file: spec.file,
    status: result?.status ?? "skipped",
    durationMs: result?.duration ?? 0,
    ...(error ? { error: error.slice(0, 300) } : {}),
    traceId,
    spans: traceId ? (spans.get(traceId) ?? []) : [],
  };
});

// The spans the services sent to the collector, grouped by trace. They're read
// now, because the namespace and its collector are deleted after the run.
async function collectSpans() {
  const read = () =>
    $`kubectl --context ${context} -n ${namespace} exec deploy/otel-collector -c reader -- cat /traces/traces.jsonl`
      .nothrow()
      .quiet()
      .text();

  // The services send spans in batches, so wait until nothing new arrives.
  let text = await read();
  for (let waited = 0; waited < 15_000; waited += 1500) {
    await Bun.sleep(1500);
    const again = await read();
    if (again.length === text.length) break;
    text = again;
  }

  const byTrace = new Map<string, ReturnType<typeof span>[]>();
  for (const line of text.split("\n").filter(Boolean)) {
    for (const resourceSpans of JSON.parse(line).resourceSpans ?? []) {
      const service = attributes(resourceSpans.resource?.attributes)["service.name"] ?? "unknown";
      for (const scope of resourceSpans.scopeSpans ?? []) {
        for (const raw of scope.spans ?? []) {
          const list = byTrace.get(raw.traceId) ?? [];
          list.push(span(raw, String(service)));
          byTrace.set(raw.traceId, list);
        }
      }
    }
  }
  for (const list of byTrace.values()) list.sort((a, b) => a.startMs - b.startMs);
  return byTrace;
}

const KINDS = ["unspecified", "internal", "server", "client", "producer", "consumer"];

// Only what the dashboard shows, in milliseconds since the epoch.
function span(raw: any, service: string) {
  const startMs = Number(BigInt(raw.startTimeUnixNano) / 1000n) / 1000;
  const endMs = Number(BigInt(raw.endTimeUnixNano) / 1000n) / 1000;
  return {
    id: raw.spanId as string,
    parentId: (raw.parentSpanId as string) || null,
    name: raw.name as string,
    service,
    kind: KINDS[raw.kind ?? 0],
    startMs,
    durationMs: Math.round((endMs - startMs) * 1000) / 1000,
    status: raw.status?.code === 2 ? "error" : "ok",
    ...(raw.status?.message ? { message: raw.status.message as string } : {}),
    attributes: attributes(raw.attributes),
  };
}

function attributes(list: { key: string; value: Record<string, unknown> }[] = []) {
  return Object.fromEntries(list.map(({ key, value }) => [key, Object.values(value)[0]]));
}

// The tag says what was asked for. The digest says what actually ran: "latest"
// is a different build every day.
const pods = JSON.parse(await $`kubectl --context ${context} -n ${namespace} get pods -l part-of=shop -o json`.text());

async function service(name: string) {
  const pod = pods.items.find((item: any) => item.metadata.labels.app === name);
  const container = pod?.spec.containers.find((c: any) => c.name === name);
  const status = pod?.status.containerStatuses?.find((c: any) => c.name === name);
  const image: string = container?.image ?? "";
  const tag = image.split(":").at(-1) ?? "";
  // A build loaded into kind by hand has no digest from a registry.
  const digest = (status?.imageID ?? "").match(/@(sha256:[0-9a-f]+)$/)?.[1] ?? null;
  return { name, tag, image, digest, revision: digest ? await revision(image, digest) : null };
}

// The commit the image was built from, which CI writes into its labels.
async function revision(image: string, digest: string): Promise<string | null> {
  const ref = `${image.replace(/:[^:/]+$/, "")}@${digest}`;
  const config = await $`docker buildx imagetools inspect ${ref} --format ${"{{json .Image}}"}`.nothrow().quiet();
  if (config.exitCode !== 0) return null;
  const parsed = JSON.parse(config.text());
  // A multi-platform image has a config per platform. They all carry the same labels.
  const first = parsed.config ? parsed : Object.values(parsed)[0];
  return (first as any)?.config?.Labels?.["org.opencontainers.image.revision"] ?? null;
}

const env = process.env;
const pr = env.GITHUB_REF?.match(/^refs\/pull\/(\d+)\//)?.[1];
const runUrl = env.GITHUB_RUN_ID
  ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`
  : null;

const record = {
  id: `${report.stats.startTime.replace(/[:.]/g, "-")}${env.GITHUB_RUN_ID ? `-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}` : ""}`,
  startedAt: report.stats.startTime,
  durationMs: Math.round(report.stats.duration),
  trigger: {
    event: env.GITHUB_EVENT_NAME ?? "local",
    pr: pr ? Number(pr) : null,
    commit: env.HEAD_SHA || env.GITHUB_SHA || null,
    url: runUrl,
  },
  outcome: tests.length > 0 && tests.every((test) => test.status === "passed") ? "passed" : "failed",
  services: await Promise.all(SERVICES.map(service)),
  tests,
};

await Bun.write(outputFile, JSON.stringify(record, null, 2) + "\n");
console.log(`${record.outcome}: ${tests.filter((t) => t.status === "passed").length} of ${tests.length} tests passed, written to ${outputFile}`);

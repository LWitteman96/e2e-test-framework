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

type Spec = { title: string; file: string; tests: { results: { status: string; duration: number; errors: { message?: string }[] }[] }[] };
type Suite = { specs: Spec[]; suites?: Suite[] };
type Report = { stats: { startTime: string; duration: number }; suites: Suite[] };

const report: Report = await Bun.file(reportFile).json();

const specs = (suites: Suite[]): Spec[] => suites.flatMap((suite) => [...suite.specs, ...specs(suite.suites ?? [])]);

const tests = specs(report.suites).map((spec) => {
  const result = spec.tests[0]?.results.at(-1);
  const error = result?.errors[0]?.message?.replace(/\x1b\[[0-9;]*m/g, "").split("\n")[0];
  return {
    title: spec.title,
    file: spec.file,
    status: result?.status ?? "skipped",
    durationMs: result?.duration ?? 0,
    ...(error ? { error: error.slice(0, 300) } : {}),
  };
});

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

# Measure gateway overhead with a mocked upstream

Run from the repository root after installing the pinned workspace dependencies:

```sh
node scripts/benchmark-local.mjs --count 500 > artifacts/benchmark-local.json
```

This command runs Miniflare/workerd locally. It never uses a real Helius key,
contacts a public RPC endpoint, or deploys a Worker. The gateway code is bundled
from the actual source, including Hono, the actual SQLite Durable Object, quotas,
management authentication, response validation, and settlement. The mock upstream
is supplied by Miniflare's outbound service binding.

## What is timed

The benchmark compares two paths in the same local runtime:

- The actual public gateway HTTP path calls admission, the mocked upstream, and
  settlement before returning a validated JSON-RPC result.
- A test-only Worker path calls the identical mocked upstream directly. This
  excludes the gateway and coordinator but retains the local Worker dispatch and
  mock-service bridge.

Neither test-only route nor the test-only alarm method exists in the production
entry point or deployment bundle. The test harness checks that actual outbound
hosts are fixed Helius mainnet/devnet hosts and that the gateway injects the
configured dummy provider secret. It records origin/path only, never query keys.

The script warms up with 20 successful calls. It then alternates the ordering of
gateway and direct-baseline samples for five runs at each concurrency of 1, 10,
and 50. It measures 100–1,000 completed getHealth calls per run. The default is 500. Before each side it waits outside the timed region for a rolling rate window
to drain. Thus each timed run fits within the configured 1,000 RPS allowance;
rejection speed is never reported as successful throughput.

The report gives p50, p95, p99, successful throughput, run ranges, and paired
percentile differences against the baseline. Quantiles use the nearest-rank
method. All successful response IDs and results are checked. Every sample must
produce exactly one mocked upstream invocation per requested call, no errors,
and no rate/budget rejections. Any violation exits nonzero instead of producing a
passing result. The script reports machine architecture, CPU count, and load.

## Correctness under contention

After the latency runs, the script sends concurrent bursts through one actual
coordinator. A credential with seven credits must admit exactly seven calls.
Two independent credentials then share a deployment budget of seventeen remaining
credits; exactly seventeen total calls may reach the mock. Budget counters and
forward counts must agree. Rejected requests must return correlated JSON-RPC IDs
and the quota error code. These trials are correctness checks, not latency samples.

Concurrency scaling on one coordinator exposes end-to-end contention effects, but
it does not directly measure internal queue time. Host scheduling, Node/workerd
bridging, and the load generator are included. Results do not establish Cloudflare
production capacity or Worker CPU time. A negative paired percentile difference
can be sampling noise and does not establish negative processing overhead.

Before asserting a capacity limit or changing architecture, profile separately
from the reported runs and identify whether the coordinator, SQL, bridge, or load
generator limits throughput. Compare timings across at least five runs. Do not
claim a speedup when the run-to-run variation covers the difference.

## Recorded local execution attempt

The command was attempted in the restricted build environment with `--count 100`.
It exited nonzero and reported:

```json
{
  "status": "blocked",
  "reason": "Local Cloudflare runtime cannot start: localhost listener EPERM. No runtime checks were executed.",
  "runs": [],
  "summary": [],
  "quotaChecks": []
}
```

No overhead percentile, throughput, contention, or production performance number
is available from that local run. The operator later reported the CI smoke check
passing; retained results for the full RPS matrix are still pending. The explicit listener probe prevents the runtime
suite from hanging or presenting unexecuted checks as passes.

## Requested fixed-rate matrix

The harness also accepts `--rps 10`, `50`, `100`, `250` or `500`. Dispatch times
are scheduled independently of response completion. Each sample reports offered
RPS, achieved throughput and scheduling lag, so a slow load generator is visible.
Service percentiles start at dispatch; scheduling delay is reported separately.
The existing default concurrency mode remains available. A scheduler self-check
proves request dispatch does not wait for previous responses.

```bash
mkdir -p artifacts
for rate in 10 50 100 250 500; do
  node scripts/benchmark-local.mjs --count 1000 --rps "$rate" > "artifacts/benchmark-${rate}rps.json" || break
done
```

Each side runs five times, alternating gateway/baseline, using 1,000 requests.
Thus sample durations vary from about 100 seconds at 10 RPS to two seconds at
500 RPS, plus drain time. Short high-rate samples do not establish sustained
production capacity. Do not infer actual storage billing from SQL statement counts.
This local matrix still cannot start under the current localhost EPERM restriction.

## Failure diagnostics

A failed run includes `failureStage` and `failureFrames` identifying the benchmark
operation and its source locations. Credential-creation and quota-response reads
also record `failureResponse` with status, bodyUsed and stream lock state before
parsing. No headers, request bodies, credentials or RPC URLs are included in these
diagnostics. A failure during quota checks leaves the report failed; partial
latency results are not a verified benchmark.

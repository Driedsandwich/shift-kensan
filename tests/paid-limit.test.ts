import { afterEach, expect, it, vi } from "vitest";
import { handler } from "../server/http";
import { samples } from "../src/data/samples";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function submit(
  forceMock = false,
  remoteAddress?: string,
  forwarded: Record<string, string> = {},
) {
  const headers = new Map<string, string | number>();
  const res = {
    statusCode: 0,
    setHeader: (key: string, value: string | number) => headers.set(key, value),
    end: vi.fn(),
  };
  await handler(
    {
      method: "POST",
      headers: { "content-type": "application/json", ...forwarded },
      socket: { remoteAddress },
      body: {
        text: "勤務の記録",
        images: [],
        prefecture: "東京都",
        payType: "hourly",
        referenceDate: "2026-11-06",
        forceMock,
      },
    } as Parameters<typeof handler>[0],
    res as unknown as Parameters<typeof handler>[1],
  );
  return { status: res.statusCode, retryAfter: headers.get("Retry-After") };
}

it("有料の呼び出しは再試行も数え、各10分窓の上限内に収める", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1_200_000);
  vi.stubEnv("AI_PROVIDER", "openai");
  vi.stubEnv("AI_API_KEY", "x");
  vi.stubEnv("AI_MODEL", "fixture-model");
  vi.stubEnv("AI_BASE_URL", "https://provider.invalid/v1");
  vi.stubEnv("RATE_LIMIT_SECRET", "s".repeat(32));
  vi.stubEnv("IP_RATE_MAX", "60");
  vi.stubEnv("PAID_CALLS_MAX", undefined);
  const response = (content: string) =>
    new Response(JSON.stringify({ choices: [{ message: { content } }] }));
  const fetcher = vi
    .fn()
    .mockImplementation(async () =>
      response(
        fetcher.mock.calls.length === 40
          ? "{}"
          : JSON.stringify(samples[1].sheet),
      ),
    );
  vi.stubGlobal("fetch", fetcher);

  for (let i = 0; i < 39; i++) expect((await submit()).status).toBe(200);
  clock.mockReturnValue(1_799_000);
  expect(await submit()).toEqual({ status: 429, retryAfter: 1 });
  expect((await submit()).status).toBe(429);
  expect((await submit(true)).status).toBe(200);
  expect(fetcher).toHaveBeenCalledTimes(40);
  clock.mockReturnValue(1_800_000);
  expect((await submit()).status).toBe(200);
  expect(fetcher).toHaveBeenCalledTimes(41);
});

it("Cookieがない複数の接続にも設定した有料呼び出しの全体上限を適用する", async () => {
  vi.spyOn(Date, "now").mockReturnValue(2_400_000);
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("AI_PROVIDER", "openai");
  vi.stubEnv("AI_API_KEY", "fixture");
  vi.stubEnv("AI_MODEL", "fixture-model");
  vi.stubEnv("AI_BASE_URL", "https://provider.invalid/v1");
  vi.stubEnv("RATE_LIMIT_SECRET", "fixture".repeat(6));
  vi.stubEnv("IP_RATE_MAX", "1");
  vi.stubEnv("PAID_CALLS_MAX", "2");
  const fetcher = vi.fn(async () =>
    new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(samples[1].sheet) } }],
    })),
  );
  vi.stubGlobal("fetch", fetcher);
  const results = await Promise.all(
    [1, 2, 3].map((host) => submit(false, `192.0.2.${host}`)),
  );
  expect(results.map((result) => result.status).sort()).toEqual([200, 200, 429]);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("Vercelの外では接続元ごとに回数を数える", async () => {
  vi.spyOn(Date, "now").mockReturnValue(3_000_000);
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("IP_RATE_MAX", "1");
  const headers = { "x-forwarded-for": "198.51.100.1" };
  expect((await submit(true, "192.0.2.1", headers)).status).toBe(200);
  expect((await submit(true, "192.0.2.2", headers)).status).toBe(200);
  expect((await submit(true, "192.0.2.1", headers)).status).toBe(429);
});

it("Vercelではプラットフォームが付けた番地ごとに回数を数える", async () => {
  vi.spyOn(Date, "now").mockReturnValue(3_600_000);
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("IP_RATE_MAX", "1");
  const submitFrom = (address: string) =>
    submit(true, "127.0.0.1", {
      "x-vercel-forwarded-for": address,
      "x-forwarded-for": "198.51.100.1",
    });
  expect((await submitFrom("192.0.2.1")).status).toBe(200);
  expect((await submitFrom("2001:db8::1")).status).toBe(200);
  expect((await submitFrom("192.0.2.1")).status).toBe(429);
});

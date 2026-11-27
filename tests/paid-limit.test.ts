import { afterEach, expect, it, vi } from "vitest";
import { handler } from "../server/http";
import { samples } from "../src/data/samples";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("有料の呼び出しは再試行も数え、各10分窓の上限内に収める", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1_200_000);
  vi.stubEnv("AI_PROVIDER", "openai");
  vi.stubEnv("AI_API_KEY", "x");
  vi.stubEnv("AI_MODEL", "fixture-model");
  vi.stubEnv("AI_BASE_URL", "https://provider.invalid/v1");
  vi.stubEnv("RATE_LIMIT_SECRET", "s".repeat(32));
  vi.stubEnv("IP_RATE_MAX", "60");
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

  async function submit(forceMock = false) {
    const headers = new Map<string, string | number>();
    const res = {
      statusCode: 0,
      setHeader: (key: string, value: string | number) =>
        headers.set(key, value),
      end: vi.fn(),
    };
    await handler(
      {
        method: "POST",
        headers: { "content-type": "application/json" },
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

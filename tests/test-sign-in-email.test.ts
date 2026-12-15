import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmailTransport, OutgoingEmail } from "@sdmx-surfer/core/stack";
import { MAGIC_LINK_SUBJECT } from "@sdmx-surfer/core/internal/auth/magic-link-email";
import { sendTestSignInEmail } from "@sdmx-surfer/core/internal/ops/test-sign-in-email";
import { profile as appProfile } from "@sdmx-surfer/core/profile";

const profile = { ...appProfile, site: { canonicalOrigin: "https://surfer.example.org" } };
const LINK = /https:\/\/surfer\.example\.org\/login\/verify\?ref=([0-9a-f]{32})\b/;

/** A transport that keeps what it is given; refuses the addresses in `refuse`. */
function recording(refuse: readonly string[] = []) {
  const sent: OutgoingEmail[] = [];
  const transport: EmailTransport = {
    name: "recording",
    async send(email) {
      if (refuse.includes(email.to)) throw new Error("mailbox unavailable");
      sent.push(email);
    },
  };
  return { sent, transport };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("sendTestSignInEmail", () => {
  it("sends users' sign-in email from EMAIL_FROM, each with its own link that matches no sign-in", async () => {
    const { sent, transport } = recording();
    const report = await sendTestSignInEmail({
      profile,
      stack: { email: transport },
      env: { EMAIL_FROM: "Surfer <surfer@example.org>" },
      to: ["ana@example.org", "ben@example.org"],
    });

    expect(report).toEqual({
      transport: "recording",
      results: [
        { to: "ana@example.org", error: null },
        { to: "ben@example.org", error: null },
      ],
    });
    expect(sent.map(({ from, to, subject }) => [from, to, subject])).toEqual([
      ["Surfer <surfer@example.org>", "ana@example.org", MAGIC_LINK_SUBJECT],
      ["Surfer <surfer@example.org>", "ben@example.org", MAGIC_LINK_SUBJECT],
    ]);
    const refs = sent.map(({ text }) => LINK.exec(text)?.[1]);
    expect(refs.every((ref) => ref !== undefined)).toBe(true);
    expect(refs[0]).not.toBe(refs[1]);
    expect(sent[0].html).toContain('href="https://surfer.example.org/login/verify?ref=' + refs[0] + '"');
  });

  it("takes the sender and origin given over the environment's, and AUTH_URL when the profile has no origin", async () => {
    const { sent, transport } = recording();
    await sendTestSignInEmail({
      profile,
      stack: { email: transport },
      env: { EMAIL_FROM: "env@example.org" },
      to: ["ana@example.org"],
      from: "given@example.org",
      origin: "https://other.example.org/ignored/path",
    });
    await sendTestSignInEmail({
      profile: { ...profile, site: { canonicalOrigin: null } },
      stack: { email: transport },
      env: { EMAIL_FROM: "env@example.org", AUTH_URL: "http://localhost:3001" },
      to: ["ana@example.org"],
    });

    expect(sent[0].from).toBe("given@example.org");
    expect(sent[0].text).toMatch(/https:\/\/other\.example\.org\/login\/verify\?ref=/);
    expect(sent[1].text).toMatch(/http:\/\/localhost:3001\/login\/verify\?ref=/);
  });

  it("sends nothing without a sender or a usable origin", async () => {
    const { sent, transport } = recording();
    const base = { profile, stack: { email: transport }, to: ["ana@example.org"] };
    await expect(sendTestSignInEmail({ ...base, env: {} })).rejects.toThrow(/No sender/);
    await expect(
      sendTestSignInEmail({ ...base, profile: { ...profile, site: { canonicalOrigin: null } }, env: { EMAIL_FROM: "s@example.org" } }),
    ).rejects.toThrow(/No origin/);
    await expect(
      sendTestSignInEmail({ ...base, env: { EMAIL_FROM: "s@example.org" }, origin: "javascript:alert(1)" }),
    ).rejects.toThrow(/not an http\(s\) URL/);
    expect(sent).toEqual([]);
  });

  it("reports a refused message and still sends the rest", async () => {
    const { sent, transport } = recording(["ana@example.org"]);
    const { results } = await sendTestSignInEmail({
      profile,
      stack: { email: transport },
      env: { EMAIL_FROM: "s@example.org" },
      to: ["ana@example.org", "ben@example.org"],
    });
    expect(results).toEqual([
      { to: "ana@example.org", error: "mailbox unavailable" },
      { to: "ben@example.org", error: null },
    ]);
    expect(sent.map(({ to }) => to)).toEqual(["ben@example.org"]);
  });

  // Magic links never print in production: a printed link is a sign-in for
  // whoever reads the log.
  it("refuses in production a transport that delivers nothing, before printing anything", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const printing: EmailTransport = { name: "console", delivers: false, send: vi.fn(async () => {}) };
    const env = { NODE_ENV: "production", EMAIL_FROM: "s@example.org" };

    // The built-in log transport, chosen when neither RESEND_API_KEY nor SMTP_URL is set.
    await expect(sendTestSignInEmail({ profile, stack: {}, env, to: ["ana@example.org"] })).rejects.toThrow(
      /production never prints a sign-in link/,
    );
    // An app's own transport that only records.
    await expect(
      sendTestSignInEmail({ profile, stack: { email: printing }, env, to: ["ana@example.org"] }),
    ).rejects.toThrow(/production never prints a sign-in link/);

    expect(printing.send).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("prints through the log transport in development", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { transport, results } = await sendTestSignInEmail({
      profile,
      stack: {},
      env: { NODE_ENV: "development", EMAIL_FROM: "s@example.org" },
      to: ["ana@example.org"],
    });
    expect([transport, results]).toEqual(["log", [{ to: "ana@example.org", error: null }]]);
    expect(String(log.mock.calls[0][0])).toMatch(LINK);
  });
});

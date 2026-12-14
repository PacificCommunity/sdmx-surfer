import { once } from "node:events";
import { createServer } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailTransport, OutgoingEmail } from "@sdmx-surfer/core/stack";

const mail = vi.hoisted(() => ({
  resendSend: vi.fn(async (): Promise<{ data: { id: string } | null; error: { message: string } | null }> => ({
    data: { id: "re_1" },
    error: null,
  })),
  resendKeys: [] as string[],
}));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send: mail.resendSend };
    constructor(key: string) {
      mail.resendKeys.push(key);
    }
  },
}));

// The app's stack, which a test may give a transport of its own; otherwise
// it leaves the choice to the environment, as both apps do.
const app = vi.hoisted((): { stack: { email?: EmailTransport } } => ({ stack: {} }));
vi.mock("@sdmx-surfer/stack", () => app);

import { buildMagicLinkBody, MAGIC_LINK_SUBJECT } from "@sdmx-surfer/core/internal/magic-link-email";
import { emailDelivers, sendEmail } from "@sdmx-surfer/core/internal/send-email";
import { profile } from "@sdmx-surfer/core/profile";

/**
 * Just enough of an SMTP server to take one plain message: no TLS, no
 * authentication, so the transport talks real SMTP without leaving the host.
 */
async function fakeSmtpServer() {
  const received = { envelope: { from: "", to: [] as string[] }, data: "" };
  const server = createServer((socket) => {
    let buffer = "";
    let inData = false;
    socket.write("220 fake ESMTP\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        if (inData) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end === -1) return;
          received.data = buffer.slice(0, end + 2);
          buffer = buffer.slice(end + 5);
          inData = false;
          socket.write("250 queued\r\n");
          continue;
        }
        const newline = buffer.indexOf("\r\n");
        if (newline === -1) return;
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 2);
        const command = line.slice(0, 4).toUpperCase();
        if (command === "EHLO" || command === "HELO") socket.write("250 fake\r\n");
        else if (command === "MAIL") {
          received.envelope.from = /<(.*)>/.exec(line)?.[1] ?? "";
          socket.write("250 ok\r\n");
        } else if (command === "RCPT") {
          received.envelope.to.push(/<(.*)>/.exec(line)?.[1] ?? "");
          socket.write("250 ok\r\n");
        } else if (command === "DATA") {
          inData = true;
          socket.write("354 go ahead\r\n");
        } else if (command === "QUIT") {
          socket.end("221 bye\r\n");
        } else socket.write("250 ok\r\n");
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    server,
    port,
    get envelope() {
      return received.envelope;
    },
    get data() {
      return received.data;
    },
  };
}

const MESSAGE = {
  to: "ana@example.org",
  subject: "Sign in",
  html: "<p>https://surfer.example.com/login/verify?ref=abc</p>",
  text: "Sign in: https://surfer.example.com/login/verify?ref=abc",
};

beforeEach(() => {
  mail.resendSend.mockClear();
  mail.resendKeys.length = 0;
  app.stack = {};
  vi.stubEnv("EMAIL_TRANSPORT", "");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("SMTP_URL", "");
  vi.stubEnv("EMAIL_FROM", "Surfer <surfer@example.com>");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sendEmail", () => {
  it("sends through Resend when RESEND_API_KEY is set, as today", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_key");
    vi.stubEnv("SMTP_URL", "smtp://mail.example.org:587");
    await sendEmail(MESSAGE);
    expect(mail.resendKeys).toEqual(["re_key"]);
    expect(mail.resendSend).toHaveBeenCalledWith({ from: "Surfer <surfer@example.com>", ...MESSAGE });
  });

  it("throws when Resend refuses, so the sign-in page reports the failure", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_key");
    mail.resendSend.mockResolvedValueOnce({ data: null, error: { message: "domain not verified" } });
    await expect(sendEmail(MESSAGE)).rejects.toThrow("domain not verified");
  });

  it("sends over SMTP_URL when that is what the deployment has", async () => {
    const smtp = await fakeSmtpServer();
    try {
      vi.stubEnv("SMTP_URL", "smtp://127.0.0.1:" + smtp.port);
      await sendEmail(MESSAGE);
    } finally {
      smtp.server.close();
    }
    expect(smtp.envelope).toEqual({ from: "surfer@example.com", to: [MESSAGE.to] });
    expect(smtp.data).toMatch(/^Subject: Sign in\r$/m);
    expect(smtp.data).toMatch(/^From: Surfer <surfer@example\.com>\r$/m);
    expect(smtp.data).toContain(MESSAGE.text);
    expect(mail.resendSend).not.toHaveBeenCalled();
  });

  it("honours an explicit EMAIL_TRANSPORT and names the variable it lacks", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_key");
    vi.stubEnv("EMAIL_TRANSPORT", "smtp");
    await expect(sendEmail(MESSAGE)).rejects.toThrow("SMTP_URL is not set");
    expect(mail.resendSend).not.toHaveBeenCalled();
  });

  it("prints the email in development when there is no transport", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await sendEmail(MESSAGE);
    expect(log).toHaveBeenCalledOnce();
    expect(String(log.mock.calls[0][0])).toContain(MESSAGE.text);
  });

  it("refuses to print in production, where a logged sign-in link is a live sign-in", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(sendEmail(MESSAGE)).rejects.toThrow("production never prints emails");
    expect(log).not.toHaveBeenCalled();
    vi.stubEnv("EMAIL_TRANSPORT", "log");
    await expect(sendEmail(MESSAGE)).rejects.toThrow("production never prints emails");
  });
});

describe("an email transport the app supplies", () => {
  it("receives the sign-in link from EMAIL_FROM, whatever the environment's transport", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_key");
    const sent: OutgoingEmail[] = [];
    app.stack = { email: { name: "postmark", send: async (email) => void sent.push(email) } };

    const verifyUrl = "https://surfer.example.com/login/verify?ref=abc123";
    await sendEmail({ to: "ana@example.org", subject: MAGIC_LINK_SUBJECT, ...buildMagicLinkBody(profile, verifyUrl) });

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ from: "Surfer <surfer@example.com>", to: "ana@example.org", subject: MAGIC_LINK_SUBJECT });
    expect(sent[0].text).toContain(verifyUrl);
    expect(sent[0].html).toContain(verifyUrl);
    expect(mail.resendSend).not.toHaveBeenCalled();
    expect(emailDelivers()).toBe(true);
  });

  it("counts the development log as no delivery, so invitations are not marked emailed", () => {
    expect(emailDelivers()).toBe(false);
    vi.stubEnv("SMTP_URL", "smtp://mail.example.org:587");
    expect(emailDelivers()).toBe(true);
  });
});

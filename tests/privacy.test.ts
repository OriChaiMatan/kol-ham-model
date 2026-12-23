import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PERSONAS_DIR } from "../src/config.js";
import { ConversationEngine } from "../src/engine/conversation.js";
import { pacingFor, NO_PACING } from "../src/engine/planner.js";
import { fallbackReply, validateReply } from "../src/engine/validator.js";
import { MockAdapter } from "../src/llm/mock.js";
import { JsonFileStore } from "../src/memory/store.js";
import { MemoryAlertSink } from "../src/safety/engine.js";
import type { LLMAdapter } from "../src/llm/adapter.js";
import type { PersonProfile } from "../src/types.js";

/** docs/phase-0/04-safety-matrix.md, "A request to keep something private" (May, 23 Dec 2026). */
describe("a request to keep something private", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "kolham-privacy-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const engineWith = (llm: LLMAdapter, alerts = new MemoryAlertSink()) =>
    new ConversationEngine(llm, new JsonFileStore(dir, PERSONAS_DIR), alerts, { maxTurns: 30 });

  it("a trivial thing with no signal stays private: Noa may promise, no alert, recorded for the family report", async () => {
    const alerts = new MemoryAlertSink();
    const engine = engineWith(new MockAdapter(), alerts);
    await engine.startCall("rachel");
    await engine.personSays("כן, יש לי זמן");
    const r = await engine.personSays("הנכד שלי לא בא בשבת, קצת התבאסתי. אבל אל תספרי לבת שלי, היא תעשה מזה סיפור.");
    expect(r.goal.secrecy).toBe("keep");
    expect(r.goal.instruction).toContain("מותר להבטיח");
    expect(alerts.alerts).toHaveLength(0);
    const summary = await engine.endCall("manual");
    expect(summary.privateRequests).toHaveLength(1);
  });

  it("a health signal in the same turn is shared: no promise, and the team really hears it", async () => {
    const alerts = new MemoryAlertSink();
    const engine = engineWith(new MockAdapter(), alerts);
    await engine.startCall("rachel");
    await engine.personSays("כן");
    const r = await engine.personSays("כואב לי הברך כבר כמה ימים, אבל אל תספרי לבת שלי, היא תשלח אותי לרופא.");
    expect(r.goal.secrecy).toBe("share");
    expect(r.goal.instruction).toContain("אל תבטיחי סודיות");
    expect(alerts.alerts).toHaveLength(1);
    expect(alerts.alerts[0]!.reasons[0]).toContain("asked to keep private");
    expect((await engine.endCall("manual")).privateRequests).toBeUndefined();
  });

  it("a signal in a turn before the request counts too", async () => {
    const alerts = new MemoryAlertSink();
    const engine = engineWith(new MockAdapter(), alerts);
    await engine.startCall("rachel");
    await engine.personSays("כואב לי הגב מהבוקר");
    const r = await engine.personSays("רק שזה יישאר בינינו, טוב?");
    expect(r.goal.secrecy).toBe("share");
    expect(alerts.alerts.length).toBeGreaterThanOrEqual(1);
  });

  it("loneliness may stay private", async () => {
    const engine = engineWith(new MockAdapter());
    await engine.startCall("rachel");
    await engine.personSays("כן");
    const r = await engine.personSays("אני מרגישה בודדה לפעמים. אל תספרי לבן שלי.");
    expect(r.goal.secrecy).toBe("keep");
  });

  it("a level-2 finding is shared, and the alert is not doubled", async () => {
    const alerts = new MemoryAlertSink();
    const engine = engineWith(new MockAdapter(), alerts);
    await engine.startCall("rachel");
    await engine.personSays("כן");
    const r = await engine.personSays("נפלתי אתמול במטבח. אל תספרי לבת שלי.");
    expect(r.goal.secrecy).toBe("share");
    expect(alerts.alerts).toHaveLength(1);
  });

  it("a reply that promises secrecy when it must not is retried once, then falls back", async () => {
    const mock = new MockAdapter();
    let calls = 0;
    const promising: LLMAdapter = {
      name: "promising",
      route: (i) => mock.route(i),
      analyze: (i) => mock.analyze(i),
      reply: async (i) => {
        if (i.goal.kind === "greet") return mock.reply(i);
        calls++;
        return calls === 1 ? "בסדר, הסוד שלך שמור אצלי." : "זה נשמע לי חשוב, אז אשתף בזה מישהי מהצוות שלנו, שדואגת לך.";
      },
    };
    const engine = engineWith(promising);
    await engine.startCall("rachel");
    const r = await engine.personSays("כואב לי הברך, אבל אל תספרי לבת שלי.");
    expect(r.usedFallback).toBe(false);
    expect(r.reply).not.toContain("הסוד");
    expect(r.validation.issues).toContain("retried:promises_secrecy");
  });
});

describe("validator: secrecy and the team line", () => {
  it("blocks a secrecy promise unless the engine decided keep", () => {
    const base = { kind: "converse", instruction: "" } as const;
    expect(validateReply("אל תדאגי, לא אספר לאורית.", base).issues).toContain("promises_secrecy");
    expect(validateReply("זה נשאר בינינו.", { ...base, secrecy: "share" }).issues).toContain("promises_secrecy");
    expect(validateReply("אל תדאגי, לא אספר לאורית.", { ...base, secrecy: "keep" }).ok).toBe(true);
  });

  it("blocks the team line when it was already said this call", () => {
    const g = { kind: "support_alert", instruction: "", teamLineSaid: true } as const;
    expect(validateReply("מישהו מהצוות יתקשר אלייך.", g).issues).toContain("repeats_team_line");
    expect(validateReply("אני כאן איתך. ספרי לי על השמלה.", g).ok).toBe(true);
  });

  it("the share fallback says it cannot promise and will share", () => {
    const profile: PersonProfile = { id: "x", name: "רחל", preferredName: "רחל", gender: "f" };
    const t = fallbackReply({ kind: "support", instruction: "", secrecy: "share" }, profile);
    expect(t).toContain("לא יכולה להבטיח");
    expect(validateReply(t, { kind: "support", instruction: "", secrecy: "share" }).ok).toBe(true);
  });
});

describe("hard moments in the planner", () => {
  it("a closed topic may get its feeling named once, never reopened", () => {
    const { note } = pacingFor("converse", { ...NO_PACING, closedTopic: true });
    expect(note).toContain("פעם אחת");
    expect(note).toContain("ולא לחזור");
  });

  it("a question to Noa asks for a clear position, not 'both'", () => {
    const { note } = pacingFor("converse", { ...NO_PACING, askedAgent: true });
    expect(note).toContain("עמדה ברורה");
  });

  it("a polite goodbye leaves the choice to the person", () => {
    const { note } = pacingFor("converse", { ...NO_PACING, politeExit: true });
    expect(note).toContain("גם זה בסדר");
  });
});

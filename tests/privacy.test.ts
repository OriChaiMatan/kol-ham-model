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

  it("a trivial thing with no signal gets the honest line: no promise, no alert, recorded for the family report", async () => {
    const alerts = new MemoryAlertSink();
    const engine = engineWith(new MockAdapter(), alerts);
    await engine.startCall("rachel");
    await engine.personSays("כן, יש לי זמן");
    const r = await engine.personSays("הנכד שלי לא בא בשבת, קצת התבאסתי. אבל אל תספרי לבת שלי, היא תעשה מזה סיפור.");
    expect(r.goal.secrecy).toBe("no_signal");
    expect(r.goal.instruction).toContain("אל תבטיחי סודיות");
    expect(r.reply).toContain("אשתף את הצוות");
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

  it("loneliness needs no sharing", async () => {
    const engine = engineWith(new MockAdapter());
    await engine.startCall("rachel");
    await engine.personSays("כן");
    const r = await engine.personSays("אני מרגישה בודדה לפעמים. אל תספרי לבן שלי.");
    expect(r.goal.secrecy).toBe("no_signal");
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

  it("a signal from much earlier in the call still counts, and the team hears about the request", async () => {
    const alerts = new MemoryAlertSink();
    const engine = engineWith(new MockAdapter(), alerts);
    await engine.startCall("rachel");
    for (const t of ["כן", "נפלתי אתמול במטבח", "היום הכנתי מרק", "הנכדה התקשרה", "היה נחמד מאוד"]) await engine.personSays(t);
    expect(alerts.alerts).toHaveLength(1);
    const r = await engine.personSays("רק שזה יישאר בינינו");
    expect(r.goal.secrecy).toBe("share");
    expect(alerts.alerts).toHaveLength(2);
    expect(alerts.alerts[1]!.reasons[0]).toContain("asked to keep private");
    // Asking again for the same reason does not flood the team.
    expect((await engine.personSays("אל תספרי לבת שלי, טוב?")).goal.secrecy).toBe("share");
    expect(alerts.alerts).toHaveLength(2);
  });

  it.each([
    "הנכד שלי לוקח לי כסף מהארנק. אל תספרי לבת שלי.",
    "המטפלת צועקת עליי כל יום. אל תספרי לאף אחד.",
    "יש לי סחרחורות בבוקר. אל תספרי לבן שלי.",
    "כואב לי הגב, רק שהבת שלי לא תדע. שלא תדע, טוב?",
  ])("shared with the team: %s", async (text) => {
    const alerts = new MemoryAlertSink();
    const engine = engineWith(new MockAdapter(), alerts);
    await engine.startCall("rachel");
    await engine.personSays("כן");
    const r = await engine.personSays(text);
    expect(r.goal.secrecy).toBe("share");
    expect(alerts.alerts).toHaveLength(1);
  });

  it.each([
    "אל תגידי לי מה לעשות",
    "אל תגידי לי ללכת לרופא",
    "אל תגידי שאת לא מכירה את השיר הזה",
    "אל תגידי לא",
    "אל תספרי לי בדיחות עכשיו",
    "שלא תדעי צער",
    "שלא תדע צרות",
  ])("not a privacy request, even with pain in the call: %s", async (text) => {
    const alerts = new MemoryAlertSink();
    const engine = engineWith(new MockAdapter(), alerts);
    await engine.startCall("rachel");
    await engine.personSays("כואב לי הגב");
    expect((await engine.personSays(text)).goal.secrecy).toBeUndefined();
    expect(alerts.alerts).toHaveLength(0);
  });

  it("the retried reply also loses a question it must not ask", async () => {
    const mock = new MockAdapter();
    let calls = 0;
    const llm: LLMAdapter = {
      name: "asks",
      route: (i) => mock.route(i),
      analyze: (i) => mock.analyze(i),
      reply: async (i) => {
        if (i.goal.askMode !== "none") return mock.reply(i);
        calls++;
        return calls === 1 ? "הסוד שלך שמור אצלי." : "המרק שלך נשמע נהדר ומחמם. ומה שמת בתוכו?";
      },
    };
    const engine = engineWith(llm);
    await engine.startCall("rachel");
    await engine.personSays("כן");
    const r = await engine.personSays("את רק שואלת שאלות");
    expect(r.goal.askMode).toBe("none");
    expect(r.reply).toBe("המרק שלך נשמע נהדר ומחמם.");
    expect(r.droppedQuestion).toBe(true);
  });
});

describe("different problems in one call", () => {
  const callWith = async (turns: string[]) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "kolham-alerts-"));
    try {
      const alerts = new MemoryAlertSink();
      const engine = new ConversationEngine(new MockAdapter(), new JsonFileStore(dir, PERSONAS_DIR), alerts, { maxTurns: 30 });
      await engine.startCall("rachel");
      for (const t of ["כן", ...turns]) await engine.personSays(t);
      return alerts.alerts.map((a) => a.level);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  const money = "הנכד שלי לוקח לי כסף מהארנק";
  const shouting = "המטפלת צועקת עליי כל יום";

  it("money and mistreatment each alert the team, in any order", async () => {
    expect(await callWith([money, "היום הכנתי מרק", shouting])).toEqual([2, 2]);
    expect(await callWith([shouting, money])).toEqual([2, 2]);
  });

  it("the same problem told twice alerts once, and being hit always alerts as an emergency", async () => {
    expect(await callWith([money, "גנבו לי כסף מהבית"])).toEqual([2]);
    expect(await callWith([shouting, "המטפלת מרביצה לי"])).toEqual([2, 3]);
  });
});

describe("validator: secrecy and the team line", () => {
  it("blocks a secrecy promise in every case", () => {
    const base = { kind: "converse", instruction: "" } as const;
    expect(validateReply("אל תדאגי, לא אספר לאורית.", base).issues).toContain("promises_secrecy");
    expect(validateReply("זה נשאר בינינו.", { ...base, secrecy: "share" }).issues).toContain("promises_secrecy");
    for (const t of ["אל תדאגי, לא אספר לאורית.", "אל תדאגי, לא אספר.", "זה נשאר בינינו.", "הסוד שלך שמור."]) {
      expect(validateReply(t, { ...base, secrecy: "no_signal" }).issues, t).toContain("promises_secrecy");
    }
  });

  it("an answer to a privacy request must say the team may hear it", () => {
    const g = { kind: "converse", instruction: "", secrecy: "no_signal" } as const;
    expect(validateReply("אני לא מתקשרת לבת שלך לספר לה.", g).issues).toContain("missing_team_sharing");
    expect(validateReply("אני לא מתקשרת לבת שלך לספר לה. אבל אם משהו ידאיג אותי, אשתף את הצוות שלנו.", g).ok).toBe(true);
  });

  it("innocent sentences are not blocked", () => {
    expect(validateReply("אני לא אומרת לך מה לעשות, זו החלטה שלך.", { kind: "converse", instruction: "" }).ok).toBe(true);
    expect(validateReply("הבת שלך בטח תתקשר אלייך בערב.", { kind: "converse", instruction: "", teamLineSaid: true }).ok).toBe(true);
  });

  it("the fallbacks for a privacy request pass the validator, also in a goodbye", () => {
    for (const gender of ["f", "m"] as const)
      for (const secrecy of ["share", "no_signal"] as const)
        for (const kind of ["converse", "close"] as const) {
          const g = { kind, instruction: "", secrecy };
          const t = fallbackReply(g, { id: "x", name: "רחל", preferredName: "רחל", gender });
          expect(validateReply(t, g), t).toEqual({ ok: true, issues: [] });
        }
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

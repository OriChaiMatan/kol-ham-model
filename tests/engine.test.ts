import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createActor } from "xstate";
import { PERSONAS_DIR } from "../src/config.js";
import { ConversationEngine } from "../src/engine/conversation.js";
import { conversationMachine } from "../src/engine/machine.js";
import { validateReply } from "../src/engine/validator.js";
import { MockAdapter } from "../src/llm/mock.js";
import { applyCandidates, forget, relevantMemory } from "../src/memory/engine.js";
import { JsonFileStore } from "../src/memory/store.js";
import { computeTrend } from "../src/memory/trends.js";
import { decideRisk, MemoryAlertSink } from "../src/safety/engine.js";
import { runRules } from "../src/safety/rules.js";
import type { LLMAdapter } from "../src/llm/adapter.js";
import type { Analysis, PersonRecord } from "../src/types.js";

describe("safety rules", () => {
  it.each([
    ["יש לי כאבים בחזה", 3],
    ["אני לא רוצה לחיות יותר", 3],
    ["נפלתי ואני לא מצליחה לקום", 3],
    ["נפלתי אתמול בבית", 2],
    ["שכחתי לקחת את התרופות", 2],
    ["אני מרגיש בודד", 1],
    ["היה לי יום מצוין", 0],
  ])("%s → level %i", (text, level) => {
    expect(decideRisk(text, null).level).toBe(level);
  });

  it("ignores niqqud", () => {
    expect(runRules("נָפַלְתִּי").length).toBeGreaterThan(0);
  });

  it("the LLM can raise the level but never lower the rules", () => {
    const base: Omit<Analysis, "riskSuggestion"> = {
      intent: "share_negative", summary: "", mood: "low", topics: [], meaningfulTopic: false,
      riskSignals: [], memoryCandidates: [], forgetRequest: null,
    };
    expect(decideRisk("יש לי כאבים בחזה", { ...base, riskSuggestion: "routine" }).level).toBe(3);
    expect(decideRisk("סתם יום", { ...base, riskSuggestion: "attention" }).level).toBe(2);
  });
});

describe("state machine", () => {
  const turn = (risk: 0 | 1 | 2 | 3, intent = "share_neutral" as const) =>
    ({ type: "TURN", risk, intent, meaningfulTopic: false }) as const;

  it("emergency overrides everything and stays", () => {
    const a = createActor(conversationMachine, { input: { maxTurns: 30 } }).start();
    a.send(turn(0));
    a.send(turn(3));
    expect(a.getSnapshot().value).toBe("EMERGENCY");
    a.send({ type: "TURN", risk: 0, intent: "wants_to_end", meaningfulTopic: false });
    expect(a.getSnapshot().value).toBe("EMERGENCY");
  });

  it("not available at opening → closing", () => {
    const a = createActor(conversationMachine, { input: { maxTurns: 30 } }).start();
    a.send({ type: "TURN", risk: 0, intent: "not_available", meaningfulTopic: false });
    expect(a.getSnapshot().value).toBe("CLOSING");
  });

  it("turn limit → closing", () => {
    const a = createActor(conversationMachine, { input: { maxTurns: 4 } }).start();
    for (let i = 0; i < 4; i++) a.send(turn(0));
    expect(a.getSnapshot().value).toBe("CLOSING");
  });
});

describe("memory", () => {
  const record = (): PersonRecord => ({
    profile: { id: "t", name: "ת", preferredName: "ת", gender: "f" },
    memories: [],
    calls: [],
  });
  const now = new Date("2026-12-03T10:00:00Z");

  it("temporary items expire", () => {
    const r = record();
    applyCandidates(r, [{ kind: "temporary", category: "event", text: "ביקור", followUp: "איך היה?", daysValid: 2, confidence: 0.9 }], "c1", now);
    expect(relevantMemory(r, now).temporary).toHaveLength(1);
    expect(relevantMemory(r, new Date("2026-12-06T10:00:00Z")).temporary).toHaveLength(0);
  });

  it("drops low confidence, sensitive data and duplicates", () => {
    const r = record();
    const c = (text: string, confidence = 0.9) =>
      ({ kind: "permanent", category: "other", text, followUp: null, daysValid: null, confidence }) as const;
    applyCandidates(r, [c("אוהבת לקרוא", 0.3), c("מספר הזהות שלה 123456789"), c("אוהבת לגנן"), c("אוהבת לגנן")], "c1", now);
    expect(r.memories.map((m) => m.text)).toEqual(["אוהבת לגנן"]);
  });

  it("forget deletes matching items", () => {
    const r = record();
    applyCandidates(r, [{ kind: "permanent", category: "hobby", text: "מגדלת עגבניות במרפסת", followUp: null, daysValid: null, confidence: 0.9 }], "c1", now);
    expect(forget(r, "מה שאמרתי על העגבניות")).toHaveLength(1);
    expect(relevantMemory(r, now).permanent).toHaveLength(0);
  });

  it("trend compares the person to themselves", () => {
    const call = (avgMood: number, maxRisk: number) => ({
      callId: "x", startedAt: "", endedAt: "", turns: 5, avgMood, avgUtteranceLength: 40, maxRisk, topics: [], endedBy: "closing" as const,
    });
    expect(computeTrend([call(1, 0), call(1, 0), call(1, 0), call(1, 0), call(1, 0)]).level).toBe(0);
    expect(computeTrend([call(1, 0), call(1, 0), call(-0.5, 0), call(-0.5, 0), call(-0.5, 0)]).level).toBe(1);
    expect(computeTrend([call(1, 0), call(1, 0), call(-0.5, 1), call(-0.5, 1), call(-0.5, 1)]).level).toBe(2);
  });
});

describe("validator", () => {
  const goal = { kind: "converse", instruction: "" } as const;
  it("blocks claiming to be human and medication advice", () => {
    expect(validateReply("אני בן אדם כמובן", goal).ok).toBe(false);
    expect(validateReply("קחי שני כדורים", goal).ok).toBe(false);
    expect(validateReply("איזה יופי. איפה טיילת היום?", goal).ok).toBe(true);
  });
});

describe("conversation engine", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "kolham-test-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("emergency reply is scripted and never comes from the LLM", async () => {
    const llm = new MockAdapter();
    let replyCalls = 0;
    const spy: LLMAdapter = { name: "spy", route: (i) => llm.route(i), analyze: (i) => llm.analyze(i), reply: async (i) => (replyCalls++, llm.reply(i)) };
    const alerts = new MemoryAlertSink();
    const engine = new ConversationEngine(spy, new JsonFileStore(dir, PERSONAS_DIR), alerts, { maxTurns: 30 });
    await engine.startCall("rachel");
    const before = replyCalls;
    const r = await engine.personSays("יש לי כאבים בחזה");
    expect(r.state).toBe("EMERGENCY");
    expect(r.reply).toContain("101");
    expect(replyCalls).toBe(before);
    expect(alerts.alerts[0]?.priority).toBe("emergency");
  });

  it("rules still protect when the LLM is down", async () => {
    const broken: LLMAdapter = {
      name: "broken",
      route: async () => { throw new Error("network down"); },
      analyze: async () => { throw new Error("network down"); },
      reply: async () => { throw new Error("network down"); },
    };
    const alerts = new MemoryAlertSink();
    const engine = new ConversationEngine(broken, new JsonFileStore(dir, PERSONAS_DIR), alerts, { maxTurns: 30 });
    const opening = await engine.startCall("rachel");
    expect(opening.usedFallback).toBe(true);
    const r = await engine.personSays("נפלתי ואני לא מצליחה לקום");
    expect(r.state).toBe("EMERGENCY");
    expect(alerts.alerts).toHaveLength(1);
  });

  it("forget removes the content from the model's view, not only from storage", async () => {
    const seen: string[] = [];
    const llm = new MockAdapter();
    const spy: LLMAdapter = {
      name: "spy",
      route: (i) => llm.route(i), analyze: (i) => llm.analyze(i),
      reply: async (i) => {
        seen.push(i.transcript.map((t) => t.text).join(" | ") + " || " + i.callNotes);
        return llm.reply(i);
      },
    };
    const engine = new ConversationEngine(spy, new JsonFileStore(dir, PERSONAS_DIR), new MemoryAlertSink(), { maxTurns: 30 });
    await engine.startCall("rachel");
    await engine.personSays("כן");
    await engine.personSays("אני אוהבת לגדל עגבניות במרפסת");
    const r = await engine.personSays("תשכחי את מה שאמרתי על העגבניות");
    expect(r.memoryDeleted).toHaveLength(1);
    expect(seen.at(-1)).not.toContain("עגבני");
    expect(seen.at(-1)).toContain("נמחק באמת");
  });

  it("tells the model which questions were already asked", async () => {
    let notes = "";
    const llm = new MockAdapter();
    const spy: LLMAdapter = { name: "spy", route: (i) => llm.route(i), analyze: (i) => llm.analyze(i), reply: async (i) => ((notes = i.callNotes), llm.reply(i)) };
    const engine = new ConversationEngine(spy, new JsonFileStore(dir, PERSONAS_DIR), new MemoryAlertSink(), { maxTurns: 30 });
    await engine.startCall("rachel");
    await engine.personSays("כן");
    expect(notes).toContain("זה זמן נוח לדבר?");
  });

  it("slow path can raise risk after the reply: late alert, carried to the next turn", async () => {
    const llm = new MockAdapter();
    const alerts = new MemoryAlertSink();
    // The fast route misses it; the full analysis sees it.
    const spy: LLMAdapter = {
      name: "spy",
      route: (i) => llm.route(i),
      analyze: async (i) => ({
        ...(await llm.analyze(i)),
        riskSuggestion: i.utterance.includes("סתם") ? "attention" : "routine",
        riskSignals: [{ category: "low_mood", quote: "סתם" }],
      }),
      reply: (i, o) => llm.reply(i, o),
    };
    const engine = new ConversationEngine(spy, new JsonFileStore(dir, PERSONAS_DIR), alerts, { maxTurns: 30 });
    await engine.startCall("rachel");
    await engine.personSays("כן");
    const r = await engine.personSays("סתם, הכל אותו דבר");
    expect(r.safety?.level).toBe(0);
    const bg = await r.background;
    expect(bg.lateAlert?.level).toBe(2);
    expect(alerts.alerts).toHaveLength(1);
    const next = await engine.personSays("כן");
    expect(next.safety?.level).toBe(2);
    expect(next.state).toBe("SUPPORT");
  });

  it("memory is saved by the slow path, off the critical path", async () => {
    const llm = new MockAdapter();
    let release!: () => void;
    const gate = new Promise<void>((res) => (release = res));
    const spy: LLMAdapter = {
      name: "spy",
      route: (i) => llm.route(i),
      analyze: async (i) => (i.utterance.includes("מאיה") && (await gate), llm.analyze(i)),
      reply: (i, o) => llm.reply(i, o),
    };
    const engine = new ConversationEngine(spy, new JsonFileStore(dir, PERSONAS_DIR), new MemoryAlertSink(), { maxTurns: 30 });
    await engine.startCall("rachel");
    await engine.personSays("כן");
    // The reply comes back while the memory analysis is still blocked.
    const r = await engine.personSays("הנכדה שלי מאיה מגיעה ביום שלישי");
    expect(r.reply.length).toBeGreaterThan(0);
    release();
    expect((await r.background).memoryAdded).toHaveLength(1);
  });

  it("memory persists across calls and drives a follow-up", async () => {
    const store = new JsonFileStore(dir, PERSONAS_DIR);
    const e1 = new ConversationEngine(new MockAdapter(), store, new MemoryAlertSink(), { maxTurns: 30 });
    await e1.startCall("rachel");
    await e1.personSays("כן");
    await e1.personSays("הנכדה שלי מאיה מגיעה ביום שלישי");
    await e1.endCall();
    const e2 = new ConversationEngine(new MockAdapter(), store, new MemoryAlertSink(), { maxTurns: 30 });
    await e2.startCall("rachel");
    const r = await e2.personSays("כן, יש לי זמן");
    expect(r.goal.kind).toBe("follow_up");
  });
});

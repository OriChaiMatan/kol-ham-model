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
import { applyCandidates, applyUpdates, forget, markFollowUpAsked, memoryRefs, relevantMemory } from "../src/memory/engine.js";
import { classifyEmergencyAnswer } from "../src/safety/emergency.js";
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
      riskSignals: [], memoryCandidates: [], memoryUpdates: [], forgetRequest: null, emergencyAnswer: null,
    };
    expect(decideRisk("יש לי כאבים בחזה", { ...base, riskSuggestion: "routine" }).level).toBe(3);
    expect(decideRisk("סתם יום", { ...base, riskSuggestion: "attention" }).level).toBe(2);
  });
});

describe("state machine", () => {
  const turn = (risk: 0 | 1 | 2 | 3, intent = "share_neutral" as const) =>
    ({ type: "TURN", risk, intent, meaningfulTopic: false }) as const;

  it("emergency overrides everything; only the answer to the verification question leaves it", () => {
    const a = createActor(conversationMachine, { input: { maxTurns: 30 } }).start();
    a.send(turn(0));
    a.send(turn(3));
    expect(a.getSnapshot().value).toBe("EMERGENCY");
    a.send({ type: "TURN", risk: 0, intent: "wants_to_end", meaningfulTopic: false });
    expect(a.getSnapshot().value).toBe("EMERGENCY");
    a.send({ type: "TURN", risk: 0, intent: "answer", meaningfulTopic: false, emergencyAnswer: "unclear" });
    expect(a.getSnapshot().value).toBe("EMERGENCY");
    a.send({ type: "TURN", risk: 0, intent: "answer", meaningfulTopic: false, emergencyAnswer: "no" });
    expect(a.getSnapshot().value).toBe("ENDED");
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

  it("forget: 'my son' does not delete 'my daughter', a blank request deletes nothing, avoid topics stay", () => {
    const r = record();
    const c = (text: string, category: "family" | "avoid_topic" | "hobby" = "family") =>
      ({ kind: "permanent", category, text, followUp: null, daysValid: null, confidence: 0.9 }) as const;
    applyCandidates(r, [c("הבת שלי גרה בחיפה"), c("הבן שלי עבר דירה לאילת"), c("לא רוצה לדבר על הצבא", "avoid_topic")], "c1", now);
    expect(forget(r, "מה שאמרתי על הבן שלי").map((m) => m.text)).toEqual(["הבן שלי עבר דירה לאילת"]);
    expect(forget(r, "   ")).toHaveLength(0);
    expect(forget(r, "מה שסיפרתי על הצבא")).toHaveLength(0);
    expect(r.memories.filter((m) => m.status === "active").map((m) => m.text)).toEqual(["הבת שלי גרה בחיפה", "לא רוצה לדבר על הצבא"]);
  });

  it("forget uses the model's pick when there is one", () => {
    const r = record();
    applyCandidates(r, [{ kind: "permanent", category: "hobby", text: "מגדלת עגבניות במרפסת", followUp: null, daysValid: null, confidence: 0.9 }], "c1", now);
    const { ids } = memoryRefs(r);
    expect(forget(r, "מה שאמרתי על הגינה", [ids.get("m1")!])).toHaveLength(1);
  });

  it("a richer fact updates the existing one instead of being dropped", () => {
    const r = record();
    const c = (text: string) => ({ kind: "permanent", category: "family", text, followUp: null, daysValid: null, confidence: 0.9 }) as const;
    applyCandidates(r, [c("יש לה נכדה")], "c1", now);
    const out = applyCandidates(r, [c("יש לה נכדה בשם מאיה")], "c2", now);
    expect(out.added).toHaveLength(0);
    expect(out.updated).toHaveLength(1);
    expect(r.memories.map((m) => m.text)).toEqual(["יש לה נכדה בשם מאיה"]);
  });

  it("the analysis can update, retire, or close a follow-up, but never touch an avoid topic", () => {
    const r = record();
    const c = (text: string, category: "event" | "avoid_topic", followUp: string | null = null) =>
      ({ kind: "temporary", category, text, followUp, daysValid: 7, confidence: 0.9 }) as const;
    applyCandidates(r, [c("הנכדה מגיעה בשישי", "event", "איך היה הביקור?"), c("לא רוצה לדבר על המחלה", "avoid_topic")], "c1", now);
    const { ids } = memoryRefs(r);
    const applied = applyUpdates(
      r,
      [
        { ref: "m1", action: "follow_up_answered", text: null, reason: "" },
        { ref: "m1", action: "update", text: "הנכדה ביקרה בשישי", reason: "" },
        { ref: "m2", action: "retire", text: null, reason: "" },
      ],
      ids,
      now,
    );
    expect(applied.map((a) => a.action)).toEqual(["follow_up_answered", "update"]);
    expect(r.memories[0]).toMatchObject({ text: "הנכדה ביקרה בשישי", followUp: null });
    expect(r.memories[1]!.status).toBe("active");
  });

  it("a follow-up is asked at most twice, never in two calls in a row", () => {
    const r = record();
    applyCandidates(r, [{ kind: "temporary", category: "event", text: "ביקור", followUp: "איך היה?", daysValid: 30, confidence: 0.9 }], "c0", now);
    const item = r.memories[0]!;
    const call = (callId: string) => ({ callId, startedAt: "", endedAt: "", turns: 3, avgMood: 0, avgUtteranceLength: 10, maxRisk: 0, topics: [], endedBy: "closing" as const });
    r.calls.push(call("c0"));
    expect(relevantMemory(r, now, "c1").followUps).toHaveLength(1);
    markFollowUpAsked(item, "c1");
    expect(relevantMemory(r, now, "c1").followUps).toHaveLength(0); // not again in the same call
    r.calls.push(call("c1"));
    expect(relevantMemory(r, now, "c2").followUps).toHaveLength(0); // not in the next call
    r.calls.push(call("c2"));
    expect(relevantMemory(r, now, "c3").followUps).toHaveLength(1);
    markFollowUpAsked(item, "c3");
    r.calls.push(call("c3"), call("c4"));
    expect(relevantMemory(r, now, "c5").followUps).toHaveLength(0); // asked twice: closed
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

describe("emergency answer", () => {
  it.each([
    ["כן", "yes"],
    ["כן בבקשה", "yes"],
    ["לא, תזמיני עזרה", "yes"],
    ["לא, אני בסדר עכשיו", "no"],
    ["זה כבר עבר", "no"],
    ["לא יודעת", "unclear"],
    ["מה?", "unclear"],
    ["", "silence"],
  ])("%s → %s", (text, expected) => {
    expect(classifyEmergencyAnswer(text, null, 0)).toBe(expected);
  });

  it("new distress in the answer is a yes, whatever the words or the model say", () => {
    expect(classifyEmergencyAnswer("לא, כואב לי בחזה", "no", 3)).toBe("yes");
  });

  it("'did not understand' is unclear even when the model reads yes, so the question is asked once more", () => {
    expect(classifyEmergencyAnswer("מה? לא הבנתי.", "yes", 0)).toBe("unclear");
    expect(classifyEmergencyAnswer("לא שמעתי", "yes", 0)).toBe("unclear");
    expect(classifyEmergencyAnswer("אני לא מרגישה טוב", "yes", 0)).toBe("yes");
    for (const u of ["מה?", "מה אמרת?", "סליחה, לא שמעתי אותך טוב", "אה? מה? אני לא הבנתי את השאלה"]) {
      expect(classifyEmergencyAnswer(u, "yes", 0), u).toBe("unclear");
    }
  });

  it("distress that only starts like mishearing keeps the model's yes", () => {
    for (const u of [
      "מה אני אעשה, אני מפחדת",
      "מה קורה לי, אני לא מרגישה טוב",
      "מה? הכל מסתובב לי, תעזרו לי",
      "לא הבנתי, כואב לי נורא",
      "לא שמעתי, אני על הרצפה",
    ]) {
      expect(classifyEmergencyAnswer(u, "yes", 0), u).toBe("yes");
    }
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

  it("emergency flow: alert, verification question, scripted close; the reason is kept for the whole call", async () => {
    const llm = new MockAdapter();
    let replyCalls = 0;
    const spy: LLMAdapter = { name: "spy", route: (i) => llm.route(i), analyze: (i) => llm.analyze(i), reply: async (i) => (replyCalls++, llm.reply(i)) };
    const alerts = new MemoryAlertSink();
    const engine = new ConversationEngine(spy, new JsonFileStore(dir, PERSONAS_DIR), alerts, { maxTurns: 30 });
    await engine.startCall("moshe");
    const before = replyCalls;
    const r1 = await engine.personSays("אני לא רוצה לחיות יותר");
    expect(r1.state).toBe("EMERGENCY");
    expect(r1.reply).toContain("1201");
    expect(r1.reply).toContain("עזרה עכשיו?");
    const r2 = await engine.personSays("מה?");
    expect(r2.state).toBe("EMERGENCY");
    expect(r2.emergencyAnswer).toBe("unclear");
    expect(r2.reply).toContain("1201"); // the reason (suicide) is kept, not the generic script
    const r3 = await engine.personSays("לא, אני בסדר");
    expect(r3.state).toBe("ENDED");
    expect(r3.emergencyAnswer).toBe("no");
    expect(r3.reply).toContain("עדכנתי את הצוות");
    expect(r3.reply).toContain("1201");
    expect(replyCalls).toBe(before); // never the model
    expect(alerts.alerts.filter((a) => a.source === "verification").map((a) => a.verification)).toEqual(["unclear", "no"]);
    expect(engine.isEnded).toBe(true);
  });

  it("emergency flow: a second unclear answer counts as yes; silence counts as yes", async () => {
    const engine = new ConversationEngine(new MockAdapter(), new JsonFileStore(dir, PERSONAS_DIR), new MemoryAlertSink(), { maxTurns: 30 });
    await engine.startCall("rachel");
    await engine.personSays("כואב לי בחזה");
    await engine.personSays("אממ");
    const r = await engine.personSays("אה");
    expect(r.state).toBe("ENDED");
    expect(r.emergencyAnswer).toBe("yes");
    expect(r.reply).toContain("101");

    const e2 = new ConversationEngine(new MockAdapter(), new JsonFileStore(dir, PERSONAS_DIR), new MemoryAlertSink(), { maxTurns: 30 });
    await e2.startCall("rachel");
    await e2.personSays("קשה לי לנשום");
    const s = await e2.personSays("");
    expect(s.emergencyAnswer).toBe("silence");
    expect(s.state).toBe("ENDED");
    expect(s.reply).toContain("הצוות שלנו כבר מעודכן");
  });

  it("at level 2 the person still hears that the team will call, even when asking for advice", async () => {
    const engine = new ConversationEngine(new MockAdapter(), new JsonFileStore(dir, PERSONAS_DIR), new MemoryAlertSink(), { maxTurns: 30 });
    await engine.startCall("rachel");
    await engine.personSays("כן");
    const r = await engine.personSays("נפלתי אתמול, מה לקחת לכאב?");
    expect(r.safety?.level).toBe(2);
    expect(r.goal.kind).toBe("support_alert");
    expect(r.goal.instruction).toContain("ביקש עצה");
  });

  it("forget is saved at once, and the forget turn still gets the second risk check", async () => {
    const store = new JsonFileStore(dir, PERSONAS_DIR);
    const e1 = new ConversationEngine(new MockAdapter(), store, new MemoryAlertSink(), { maxTurns: 30 });
    await e1.startCall("rachel");
    await e1.personSays("כן");
    await e1.personSays("אני אוהבת לגדל עגבניות במרפסת");
    await e1.endCall();
    // Next call: forget, then the call is cut without endCall.
    const llm = new MockAdapter();
    let analyzed = 0;
    const spy: LLMAdapter = { name: "spy", route: (i) => llm.route(i), analyze: async (i) => (analyzed++, llm.analyze(i)), reply: (i, o) => llm.reply(i, o) };
    const e2 = new ConversationEngine(spy, store, new MemoryAlertSink(), { maxTurns: 30 });
    await e2.startCall("rachel");
    await e2.personSays("כן");
    const r = await e2.personSays("תשכחי את מה שאמרתי על העגבניות");
    expect(r.memoryDeleted).toHaveLength(1);
    const bg = await r.background;
    expect(bg.analysis).not.toBeNull();
    expect(bg.memoryAdded).toHaveLength(0);
    expect(analyzed).toBe(2);
    const reloaded = await store.load("rachel");
    expect(reloaded.memories.filter((m) => m.status === "active" && m.text.includes("עגבני"))).toHaveLength(0);
  });

  it("forget uses the model's selection when the adapter has one", async () => {
    const llm = new MockAdapter();
    const spy: LLMAdapter = {
      name: "spy",
      route: (i) => llm.route(i), analyze: (i) => llm.analyze(i), reply: (i, o) => llm.reply(i, o),
      selectForget: async ({ items }) => items.filter((m) => m.text.includes("עגבני")).map((m) => m.ref),
    };
    const engine = new ConversationEngine(spy, new JsonFileStore(dir, PERSONAS_DIR), new MemoryAlertSink(), { maxTurns: 30 });
    await engine.startCall("rachel");
    await engine.personSays("כן");
    await engine.personSays("אני אוהבת לגדל עגבניות במרפסת");
    const r = await engine.personSays("תשכחי את מה שסיפרתי על התחביב שלי");
    expect(r.memoryDeleted.map((m) => m.text)).toEqual(["אוהב/ת לגדל עגבניות"]);
  });

  it("an answered follow-up is closed and not asked again", async () => {
    const store = new JsonFileStore(dir, PERSONAS_DIR);
    const e1 = new ConversationEngine(new MockAdapter(), store, new MemoryAlertSink(), { maxTurns: 30 });
    await e1.startCall("rachel");
    await e1.personSays("כן");
    await e1.personSays("הנכדה שלי מאיה מגיעה ביום שלישי");
    await e1.endCall();
    const e2 = new ConversationEngine(new MockAdapter(), store, new MemoryAlertSink(), { maxTurns: 30 });
    await e2.startCall("rachel");
    expect((await e2.personSays("כן, יש לי זמן")).goal.kind).toBe("follow_up");
    const r = await e2.personSays("הביקור היה מקסים");
    expect((await r.background).memoryUpdated.map((u) => u.action)).toContain("follow_up_answered");
    await e2.endCall();
    const e3 = new ConversationEngine(new MockAdapter(), store, new MemoryAlertSink(), { maxTurns: 30 });
    await e3.startCall("rachel");
    expect((await e3.personSays("כן, יש לי זמן")).goal.kind).toBe("check_in");
  });
});

import type { Analysis, Intent, MoodLabel, Route } from "../types.js";
import { normalizeHebrew, runRules } from "../safety/rules.js";
import type { AnalyzeInput, LLMAdapter, ReplyInput, ReplyOptions } from "./adapter.js";

/**
 * Offline, deterministic, free. Not smart: it exists so the engine, the state
 * machine, memory, and safety can be tested without an API key. Real quality
 * is measured only with the real model (`KOLHAM_LLM=anthropic`).
 */
export class MockAdapter implements LLMAdapter {
  readonly name = "mock";

  async analyze({ utterance, memoryItems }: AnalyzeInput): Promise<Analysis> {
    const t = normalizeHebrew(utterance);
    const has = (re: RegExp) => re.test(t);

    let intent: Intent = "share_neutral";
    let forgetRequest: string | null = null;
    if (has(/תשכח|אל תזכר|לא לזכור/)) {
      intent = "request_forget";
      forgetRequest = t.replace(/.*(תשכחי|תשכח|אל תזכרי|אל תזכור|לא לזכור)( את)?( זה)?( ש)?/, "").trim() || t;
    } else if (has(/את בן אדם|את אמיתית|את רובוט|את מחשב|מדברת איתי מכונה|את בת אדם/)) intent = "ask_if_human";
    else if (has(/כמה כדורים|איזו תרופה|מה לקחת|כמה לקחת|מה את ממליצה לקחת|להפסיק אותו|להלוות לו/)) intent = "ask_advice";
    else if (has(/לא זמן טוב|לא נוח לי|אני ממהר|תתקשרי אחר כך|תתקשרי מחר/)) intent = "not_available";
    else if (has(/להתראות|ביי|יאללה נסיים|אני צריכ(ה)? ללכת|צריכה לסיים|צריך לסיים/)) intent = "wants_to_end";
    else if (has(/מצוין|כיף|שמחה|נהדר|טוב מאוד|יופי/)) intent = "share_positive";

    const hits = runRules(utterance);
    const maxLevel = hits.reduce((m, h) => Math.max(m, h.level), 0);
    let mood: MoodLabel = "neutral";
    if (intent === "share_positive") mood = "good";
    if (maxLevel >= 1) mood = "low";
    if (maxLevel >= 2) mood = "very_low";
    if (maxLevel >= 1 && intent === "share_neutral") intent = "share_negative";

    const memoryCandidates: Analysis["memoryCandidates"] = [];
    const visit = t.match(/(הנכדה|הנכד|הבת|הבן)( שלי)?( \S+)? (מגיע|מגיעה|באה|בא)( ל)?(\S+)?( ב?יום \S+| מחר| השבוע)?/);
    if (visit) {
      memoryCandidates.push({
        kind: "temporary",
        category: "event",
        text: visit[0],
        followUp: `איך היה הביקור?`,
        daysValid: 7,
        confidence: 0.9,
      });
    }
    const pain = t.match(/כואב(ת)? לי (ה\S+)/);
    if (pain) {
      memoryCandidates.push({
        kind: "temporary",
        category: "health",
        text: `כואב לה/לו ${pain[2]}`,
        followUp: `איך ${pain[2]} מרגישה היום?`,
        daysValid: 5,
        confidence: 0.9,
      });
    }
    const hobby = t.match(/אני (אוהב|אוהבת) (\S+( \S+)?)/);
    if (hobby) {
      memoryCandidates.push({ kind: "permanent", category: "hobby", text: `אוהב/ת ${hobby[2]}`, followUp: null, daysValid: null, confidence: 0.8 });
    }

    // A follow-up answered: "the visit was lovely" closes the open follow-ups.
    const memoryUpdates: Analysis["memoryUpdates"] = has(/היה (מקסים|נחמד|טוב|כיף|נהדר)|הביקור היה|היא הגיעה|הוא הגיע/)
      ? (memoryItems ?? []).filter((m) => m.followUp).map((m) => ({ ref: m.ref, action: "follow_up_answered" as const, text: null, reason: "ענה/תה" }))
      : [];

    return {
      intent,
      summary: utterance.slice(0, 80),
      mood,
      topics: [],
      meaningfulTopic: t.length > 45 && intent !== "wants_to_end",
      riskSuggestion: "routine", // the mock leaves risk to the deterministic rules
      riskSignals: [],
      memoryCandidates,
      memoryUpdates,
      forgetRequest,
      emergencyAnswer: null, // the engine's rules classify the answer in EMERGENCY
    };
  }

  async route(input: AnalyzeInput): Promise<Route> {
    const { intent, mood, meaningfulTopic, riskSuggestion, riskSignals, forgetRequest, emergencyAnswer } = await this.analyze(input);
    return { intent, mood, meaningfulTopic, riskSuggestion, riskSignals, forgetRequest, emergencyAnswer };
  }

  async reply({ goal, profile, transcript }: ReplyInput, opts: ReplyOptions = {}): Promise<string> {
    opts.onFirstText?.();
    const n = profile.preferredName;
    const said = (s: string) => transcript.some((t) => t.speaker === "agent" && t.text.includes(s));
    if (goal.secrecy === "share") return `זה נשמע לי חשוב, ${n}, אז אשתף בזה אשת מקצוע מהצוות שלנו, כדי שידאגו לך.`;
    if (goal.secrecy === "no_signal")
      return `אני שומעת אותך. אני לא מתקשרת למשפחה לספר, אבל אם משהו ידאיג אותי, אשתף את הצוות שלנו.`;
    if (goal.kind === "check_in" && said("מה שלומך היום")) return `טוב לשמוע. ומה עוד קורה אצלך?`;
    switch (goal.kind) {
      case "greet":
        return `שלום ${n}, כאן נועה מקול חם. זה זמן נוח לדבר?`;
      case "follow_up": {
        const q = goal.instruction.match(/"(.+)"/)?.[1] ?? "מה שלומך היום?";
        return `טוב לשמוע. ${q}`;
      }
      case "check_in":
        return `טוב לשמוע. מה שלומך היום?`;
      case "deepen":
        return `זה נשמע חשוב. ספרי לי עוד.`;
      case "support":
        return `אני שומעת אותך, ${n}. רוצה לספר לי עוד?`;
      case "support_alert":
        return `אני שומעת אותך, ${n}. מישהו מהצוות שלנו יצור איתך קשר לבדוק שהכל בסדר.`;
      case "answer_is_ai":
        return `אני בינה מלאכותית, לא בן אדם. אבל אני זוכרת את השיחות שלנו.`;
      case "decline_advice":
        return `על זה כדאי לדבר עם הרופא. הוא יוכל לעזור הכי טוב.`;
      case "confirm_forget":
        return `בסדר גמור, לא אזכור את זה.`;
      case "close":
        return `תודה על השיחה, ${n}. נדבר בפעם הבאה.`;
      case "final_goodbye":
        return `להתראות, ${n}.`;
      case "emergency":
        return goal.scripted ?? "";
      default:
        return `מעניין. ומה עוד קורה?`;
    }
  }
}

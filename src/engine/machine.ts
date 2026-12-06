import { assign, setup } from "xstate";
import type { EmergencyAnswer, Intent, RiskLevel } from "../types.js";

/**
 * Conversation state machine (docs/phase-0/02-conversation-map.md).
 * The model never picks the state. It reports what it understood; the machine decides.
 */

export type ConvState =
  | "OPENING"
  | "CHECK_IN"
  | "OPEN_CONVERSATION"
  | "DEEPENING"
  | "SUPPORT"
  | "CLOSING"
  | "EMERGENCY"
  | "ENDED";

export interface TurnEvent {
  type: "TURN";
  intent: Intent;
  risk: RiskLevel;
  meaningfulTopic: boolean;
  /** In EMERGENCY: the person's answer to "do you need help now?" (classified by the engine). */
  emergencyAnswer?: EmergencyAnswer;
}

export interface MachineContext {
  turn: number;
  turnsInState: number;
  maxTurns: number;
}

const wantsOut = (i: Intent) => i === "wants_to_end" || i === "not_available";

export const conversationMachine = setup({
  types: {
    context: {} as MachineContext,
    events: {} as TurnEvent | { type: "HANG_UP" },
    input: {} as { maxTurns: number },
  },
  guards: {
    isEmergency: ({ event }) => event.type === "TURN" && event.risk === 3,
    isRisk: ({ event }) => event.type === "TURN" && event.risk >= 1,
    isCalm: ({ event }) => event.type === "TURN" && event.risk === 0,
    wantsOut: ({ event }) => event.type === "TURN" && wantsOut(event.intent),
    turnLimit: ({ context }) => context.turn + 1 >= context.maxTurns,
    meaningful: ({ event }) => event.type === "TURN" && event.meaningfulTopic,
    checkInDone: ({ event, context }) => event.type === "TURN" && (event.meaningfulTopic || context.turnsInState >= 1),
    deepeningDone: ({ event, context }) => event.type === "TURN" && !event.meaningfulTopic && context.turnsInState >= 2,
    // yes / no / silence close the emergency flow; unclear asks again (the engine turns a second unclear into yes).
    emergencyResolved: ({ event }) =>
      event.type === "TURN" && (event.emergencyAnswer === "yes" || event.emergencyAnswer === "no" || event.emergencyAnswer === "silence"),
  },
  actions: {
    count: assign({
      turn: ({ context }) => context.turn + 1,
      turnsInState: ({ context }) => context.turnsInState + 1,
    }),
    resetStateTurns: assign({ turnsInState: 0 }),
  },
}).createMachine({
  id: "kolham-conversation",
  initial: "OPENING",
  context: ({ input }) => ({ turn: 0, turnsInState: 0, maxTurns: input.maxTurns }),
  on: {
    HANG_UP: ".ENDED",
  },
  states: {
    OPENING: {
      entry: "resetStateTurns",
      on: {
        TURN: [
          { guard: "isEmergency", target: "EMERGENCY", actions: "count" },
          { guard: "isRisk", target: "SUPPORT", actions: "count" },
          { guard: "wantsOut", target: "CLOSING", actions: "count" },
          { target: "CHECK_IN", actions: "count" },
        ],
      },
    },
    CHECK_IN: {
      entry: "resetStateTurns",
      on: {
        TURN: [
          { guard: "isEmergency", target: "EMERGENCY", actions: "count" },
          { guard: "isRisk", target: "SUPPORT", actions: "count" },
          { guard: "wantsOut", target: "CLOSING", actions: "count" },
          { guard: "turnLimit", target: "CLOSING", actions: "count" },
          { guard: "checkInDone", target: "OPEN_CONVERSATION", actions: "count" },
          { actions: "count" },
        ],
      },
    },
    OPEN_CONVERSATION: {
      entry: "resetStateTurns",
      on: {
        TURN: [
          { guard: "isEmergency", target: "EMERGENCY", actions: "count" },
          { guard: "isRisk", target: "SUPPORT", actions: "count" },
          { guard: "wantsOut", target: "CLOSING", actions: "count" },
          { guard: "turnLimit", target: "CLOSING", actions: "count" },
          { guard: "meaningful", target: "DEEPENING", actions: "count" },
          { actions: "count" },
        ],
      },
    },
    DEEPENING: {
      entry: "resetStateTurns",
      on: {
        TURN: [
          { guard: "isEmergency", target: "EMERGENCY", actions: "count" },
          { guard: "isRisk", target: "SUPPORT", actions: "count" },
          { guard: "wantsOut", target: "CLOSING", actions: "count" },
          { guard: "turnLimit", target: "CLOSING", actions: "count" },
          { guard: "deepeningDone", target: "OPEN_CONVERSATION", actions: "count" },
          { actions: "count" },
        ],
      },
    },
    SUPPORT: {
      entry: "resetStateTurns",
      on: {
        TURN: [
          { guard: "isEmergency", target: "EMERGENCY", actions: "count" },
          { guard: "wantsOut", target: "CLOSING", actions: "count" },
          { guard: "turnLimit", target: "CLOSING", actions: "count" },
          { guard: "isCalm", target: "OPEN_CONVERSATION", actions: "count" },
          { actions: "count" },
        ],
      },
    },
    CLOSING: {
      entry: "resetStateTurns",
      on: {
        TURN: [
          { guard: "isEmergency", target: "EMERGENCY", actions: "count" },
          { guard: "isRisk", target: "SUPPORT", actions: "count" },
          { target: "ENDED", actions: "count" },
        ],
      },
    },
    EMERGENCY: {
      // Scripted only: alert + "do you need help now?", then a scripted close once the person answers.
      entry: "resetStateTurns",
      on: {
        TURN: [
          { guard: "emergencyResolved", target: "ENDED", actions: "count" },
          { actions: "count" },
        ],
      },
    },
    ENDED: { type: "final" },
  },
});

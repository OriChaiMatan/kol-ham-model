import { spawn } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_DIR, MAX_TURNS, PERSONAS_DIR, makeLLM } from "../config.js";
import { ConversationEngine, type BackgroundResult, type TurnResult } from "../engine/conversation.js";
import { relevantMemory } from "../memory/engine.js";
import { JsonFileStore } from "../memory/store.js";
import { FileAlertSink } from "../safety/engine.js";

/**
 * Local browser window for the chat, instead of the terminal. Same engine as `npm run chat`.
 *   npm run chat:web               # opens http://127.0.0.1:4321
 *   npm run chat:web -- --no-open  # don't open the browser
 * Listens on 127.0.0.1 only. One call at a time (a dev tool, not a server for others).
 */
const args = process.argv.slice(2);
const PORT = Number(process.env.KOLHAM_WEB_PORT ?? 4321);
const HOST = "127.0.0.1";
const PAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), "index.html");

let engine: ConversationEngine | null = null;
let personId = "";
let lastBackground: Promise<BackgroundResult> | null = null;
/** Requests run one after another, so two turns never overlap on the engine. */
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
};

/** A turn without its background promise, ready for JSON. */
function turnJson(r: TurnResult) {
  const { background: _bg, ...rest } = r;
  return rest;
}

function memoryJson() {
  if (!engine) return [];
  const ctx = relevantMemory(engine.person, new Date());
  return [...ctx.permanent, ...ctx.temporary, ...ctx.avoidTopics].map((m) => ({
    kind: m.kind,
    category: m.category,
    text: m.text,
    followUp: m.followUp,
    expiresAt: m.expiresAt,
  }));
}

async function personas(): Promise<string[]> {
  return (await readdir(PERSONAS_DIR)).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 100_000) throw new Error("Request too large");
  }
  return raw ? JSON.parse(raw) : {};
}

function send(res: ServerResponse, status: number, body: unknown, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

async function endCurrent() {
  // Safe to call twice: once ended, endCall returns the saved summary.
  if (engine) await engine.endCall("manual");
}

const routes: Record<string, (req: IncomingMessage) => Promise<unknown>> = {
  "GET /api/personas": async () => ({ personas: await personas() }),

  "POST /api/start": async (req) => {
    const body = await readBody(req);
    const id = String(body.person ?? "rachel");
    if (!(await personas()).includes(id)) throw new Error(`Unknown persona: ${id}`);
    await endCurrent();
    const llm = makeLLM(body.mock === true);
    engine = new ConversationEngine(
      llm,
      new JsonFileStore(DATA_DIR, PERSONAS_DIR),
      new FileAlertSink(path.join(DATA_DIR, "alerts.jsonl")),
      { maxTurns: MAX_TURNS },
    );
    personId = id;
    const first = await engine.startCall(id);
    lastBackground = null;
    return {
      model: llm.name,
      person: engine.person.profile,
      previousCalls: engine.person.calls.length,
      turn: turnJson(first),
      memory: memoryJson(),
    };
  },

  "POST /api/say": async (req) => {
    if (!engine) throw new Error("No call. Start one first.");
    if (engine.isEnded) throw new Error("The call has ended. Start a new one.");
    const text = String((await readBody(req)).text ?? "").trim();
    if (!text) throw new Error("Empty message");
    const r = await engine.personSays(text);
    lastBackground = r.background;
    return { turn: turnJson(r), ended: engine.isEnded };
  },

  // The slow path (memory, second risk check) lands after the reply. The page asks for it right after each turn.
  "GET /api/background": async () => {
    const bg = lastBackground ? await lastBackground : null;
    lastBackground = null;
    return { background: bg, memory: memoryJson() };
  },

  "POST /api/end": async () => {
    if (!engine) throw new Error("No call.");
    const summary = await engine.endCall("manual");
    return { summary, memory: memoryJson(), personId };
  },
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${HOST}`);
  try {
    if (req.method === "GET" && url.pathname === "/") {
      return send(res, 200, await readFile(PAGE, "utf8"), "text/html; charset=utf-8");
    }
    const handler = routes[`${req.method} ${url.pathname}`];
    if (!handler) return send(res, 404, { error: "Not found" });
    send(res, 200, await serial(() => handler(req)));
  } catch (err) {
    send(res, 500, { error: (err as Error).message });
  }
});

server.listen(PORT, HOST, () => {
  const address = `http://${HOST}:${PORT}`;
  console.log(`KolHam chat window: ${address}  (Ctrl+C to stop)`);
  if (!args.includes("--no-open")) {
    const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
    spawn(cmd, [address], { stdio: "ignore", detached: true }).on("error", () => undefined).unref();
  }
});

// Ctrl+C: save the call (memory, summary) before exiting.
process.on("SIGINT", async () => {
  try {
    await serial(endCurrent);
  } finally {
    process.exit(0);
  }
});

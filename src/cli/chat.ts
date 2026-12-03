import path from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { DATA_DIR, MAX_TURNS, PERSONAS_DIR, makeLLM } from "../config.js";
import { ConversationEngine } from "../engine/conversation.js";
import { JsonFileStore } from "../memory/store.js";
import { relevantMemory } from "../memory/engine.js";
import { FileAlertSink } from "../safety/engine.js";
import { backgroundPanel, bold, dim, enginePanel } from "./format.js";

/**
 * Text conversation with the agent. You play the person.
 *   npm run chat                      # rachel, real model
 *   npm run chat -- --person moshe    # another persona
 *   npm run chat -- --mock            # offline, no API key
 *   npm run chat -- --quiet           # hide the engine panel
 * Commands during the call: /memory  /end  /quit
 */
const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const personId = arg("person") ?? "rachel";
const quiet = args.includes("--quiet");
const llm = makeLLM(args.includes("--mock"));

const engine = new ConversationEngine(
  llm,
  new JsonFileStore(DATA_DIR, PERSONAS_DIR),
  new FileAlertSink(path.join(DATA_DIR, "alerts.jsonl")),
  { maxTurns: MAX_TURNS },
);

const show = async (r: Awaited<ReturnType<typeof engine.personSays>>) => {
  console.log(`\n${bold("נועה:")} ${r.reply}`);
  if (quiet) return;
  console.log(enginePanel(r));
  // The slow path (memory, second risk check) lands after the reply.
  const bg = backgroundPanel(await r.background);
  if (bg) console.log(bg);
};

console.log(dim(`KolHam conversation engine · model: ${llm.name} · person: ${personId}`));
console.log(dim(`Commands: /memory  /end  /quit\n`));

const first = await engine.startCall(personId);
const name = engine.person.profile.preferredName;
console.log(dim(`Previous calls: ${engine.person.calls.length}`));
await show(first);

// Created only now, after the async opening, so no piped line is read before the loop listens.
// Line iterator (not rl.question) so piped input works too: `cat script.txt | npm run chat`.
const rl = createInterface({ input, output, terminal: input.isTTY });
const prompt = () => output.write(`\n${bold(`${name}:`)} `);
prompt();
for await (const line of rl) {
  const text = line.trim();
  if (!text) {
    prompt();
    continue;
  }
  if (text === "/quit" || text === "/end") break;
  if (text === "/memory") {
    const ctx = relevantMemory(engine.person, new Date());
    for (const m of [...ctx.permanent, ...ctx.temporary, ...ctx.avoidTopics]) {
      console.log(dim(`  [${m.kind}/${m.category}] ${m.text}${m.expiresAt ? ` (until ${m.expiresAt.slice(0, 10)})` : ""}`));
    }
    prompt();
    continue;
  }
  if (!input.isTTY) console.log(text); // echo piped lines so the transcript reads well
  await show(await engine.personSays(text));
  if (engine.isEnded) break;
  prompt();
}

const summary = await engine.endCall("manual");
console.log(
  dim(
    `\nCall ended · turns ${summary.turns} · avg mood ${summary.avgMood.toFixed(2)} · max risk ${summary.maxRisk} · memory saved to data/${personId}.json`,
  ),
);
rl.close();

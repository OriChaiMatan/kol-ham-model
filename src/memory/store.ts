import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { PersonProfileSchema, PersonRecordSchema, type PersonRecord } from "../types.js";

/** Storage interface. V1 is JSON files; Supabase later, same interface. */
export interface MemoryStore {
  load(personId: string): Promise<PersonRecord>;
  save(record: PersonRecord): Promise<void>;
}

export class JsonFileStore implements MemoryStore {
  constructor(
    private readonly dataDir: string,
    private readonly personasDir: string,
  ) {}

  private fileFor(personId: string) {
    if (!/^[a-z0-9_-]+$/i.test(personId)) throw new Error(`Invalid person id: ${personId}`);
    return path.join(this.dataDir, `${personId}.json`);
  }

  async load(personId: string): Promise<PersonRecord> {
    try {
      const raw = await readFile(this.fileFor(personId), "utf8");
      return PersonRecordSchema.parse(JSON.parse(raw));
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      // First time: seed from the synthetic persona file.
      const personaRaw = await readFile(path.join(this.personasDir, `${personId}.json`), "utf8");
      const persona = JSON.parse(personaRaw);
      const profile = PersonProfileSchema.parse(persona.profile);
      return PersonRecordSchema.parse({ profile, memories: persona.memories ?? [], calls: persona.calls ?? [] });
    }
  }

  async save(record: PersonRecord): Promise<void> {
    await mkdir(this.dataDir, { recursive: true });
    await writeFile(this.fileFor(record.profile.id), JSON.stringify(record, null, 2), "utf8");
  }
}

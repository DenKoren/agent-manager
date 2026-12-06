import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { type AgentRecord, loadRecord } from '../agent/record.js';

/**
 * Saves agent records as JSON files: <dir>/agents/<name>.json. A loaded record
 * has the defaults for the fields that an older file does not have.
 * A write goes to a temporary file first, then it replaces the old file,
 * so that a failure cannot leave a partial file.
 */
export class StateStore {
  private readonly dir: string;

  constructor(stateDir: string) {
    this.dir = join(stateDir, 'agents');
  }

  private file(name: string): string {
    return join(this.dir, `${name}.json`);
  }

  async get(name: string): Promise<AgentRecord | null> {
    let text: string;
    try {
      text = await readFile(this.file(name), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    try {
      return loadRecord({ ...JSON.parse(text), name });
    } catch {
      throw new SandboxError(
        SandboxErrorCode.BackendFailure,
        `the state file of agent '${name}' is damaged`,
        {
          file: this.file(name),
        },
      );
    }
  }

  async list(): Promise<AgentRecord[]> {
    let files: string[];
    try {
      files = await readdir(this.dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const names = files.filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -'.json'.length));
    const records = await Promise.all(names.sort().map((n) => this.get(n)));
    return records.filter((r): r is AgentRecord => r !== null);
  }

  async put(record: AgentRecord): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const tmp = `${this.file(record.name)}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    await rename(tmp, this.file(record.name));
  }

  async delete(name: string): Promise<void> {
    await rm(this.file(name), { force: true });
  }
}

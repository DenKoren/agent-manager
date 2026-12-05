import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type MountSpec, type PortGrant, SandboxError, SandboxErrorCode } from '@agent-manager/contract';

/** The saved (wanted) state of one agent. "prepare" makes the runtime match it. */
export interface AgentRecord {
  version: 1;
  name: string;
  createdAt: string;
  mounts: MountSpec[];
  ports: PortGrant[];
  web: string[];
  networks: string[];
  /** Internet mode of the web proxy. Missing in older files: false. */
  internet?: boolean;
  /** Agent type (see "agent-types/"). Missing in older files: "custom". */
  type?: string;
  /** Group: the workloads of one group share an internal network. */
  group?: string;
  /** Options of the agent type (for example, the hermes-agent directory). */
  options?: Record<string, string>;
}

export function newRecord(name: string, now = new Date()): AgentRecord {
  return {
    version: 1,
    name,
    createdAt: now.toISOString(),
    mounts: [],
    ports: [],
    web: [],
    networks: [],
    internet: false,
  };
}

/**
 * Saves agent records as JSON files: <dir>/agents/<name>.json.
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
      return JSON.parse(text) as AgentRecord;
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

import type { WorkloadSetup } from '../agent/setup.js';

/** One step or topic of a guide. `body` is plain text; lines that start with "$ " are commands. */
export interface GuideSection {
  heading: string;
  body: string;
}

export interface Guide {
  topic: string;
  title: string;
  sections: GuideSection[];
  /** Files that the guide tells the user to make, by file name. */
  files: Record<string, string>;
}

export interface GuideInput {
  /** The agent name. Default: the default agent of the guide. */
  agent?: string;
}

/** A guide for one workload. Each guide is one file in "guides/" and is registered in "guides/index.ts". */
export interface GuideDefinition {
  topic: string;
  summary: string;
  /** The agent name that the guide uses when the user gives none. */
  defaultAgent: string;
  /** The agent type of that name, for the defaults of the type (for example /workspace/dyn). */
  type?: string;
  render(setup: WorkloadSetup): Guide;
}

export function defineGuide(guide: GuideDefinition): GuideDefinition {
  return guide;
}

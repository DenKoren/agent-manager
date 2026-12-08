import { type MountSpec, SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import {
  BIND,
  ENSURE_DIR,
  LIST,
  REMOVE_ZONE,
  SEES_ZONE,
  SETUP_ROOT,
  UNBIND,
  UNMOUNT_ROOT,
  VmExit,
} from '../backend/scripts.js';
import type { VmShell } from '../backend/vm.js';
import type { SandboxConfig } from '../config.js';

export interface ActiveMount {
  name: string;
  hostPath: string;
  readOnly: boolean;
}

/** Decode the escapes of /proc/self/mountinfo: space, tab, newline and backslash. */
export function decodeMountinfo(text: string): string {
  return text.replace(/\\(040|011|012|134)/g, (_, code: string) =>
    String.fromCharCode(Number.parseInt(code, 8)),
  );
}

export function parseMountList(output: string): ActiveMount[] {
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [name = '', source = '', mode = ''] = line.split('\t');
      return { name: decodeMountinfo(name), hostPath: decodeMountinfo(source), readOnly: mode === 'ro' };
    });
}

/**
 * The drop zones in the OrbStack VM. Each agent has one zone. The workload
 * mounts its zone with rslave propagation, so that a bind mount into the zone
 * appears in the workload at once.
 */
export class DropZone {
  constructor(
    private readonly vm: VmShell,
    private readonly config: SandboxConfig,
  ) {}

  zonePath(agent: string): string {
    return `${this.config.vmRoot}/${agent}`;
  }

  private fail(action: string, stderr: string): SandboxError {
    return new SandboxError(
      SandboxErrorCode.BackendFailure,
      `${action} failed: ${stderr.trim() || 'unknown error'}`,
    );
  }

  /** Make the drop zone root ready. Returns the entries that Docker made before the root existed. */
  async setup(): Promise<string[]> {
    const r = await this.vm.run(SETUP_ROOT, [this.config.vmRoot]);
    if (r.code !== 0) throw this.fail('drop zone setup', r.stderr);
    return r.stdout
      .split('\n')
      .filter((l) => l.startsWith('STALE '))
      .map((l) => l.slice('STALE '.length));
  }

  async ensure(agent: string): Promise<void> {
    const r = await this.vm.run(ENSURE_DIR, [this.zonePath(agent)]);
    if (r.code !== 0) throw this.fail('drop zone creation', r.stderr);
  }

  /**
   * Bind a host directory into the zone. If `workloadPid` is given, first
   * make sure that the workload sees the zone at `mountTarget` (it does not if
   * it started before the zone, or if it mounts the zone at another path).
   */
  async bind(
    agent: string,
    mount: MountSpec,
    { mountTarget, workloadPid }: { mountTarget: string; workloadPid?: number },
  ): Promise<void> {
    const r = await this.vm.run(BIND, [
      mount.hostPath,
      `${this.zonePath(agent)}/${mount.name}`,
      mount.readOnly ? '1' : '0',
      this.config.vmRoot,
      workloadPid ? String(workloadPid) : '',
      mountTarget,
    ]);
    switch (r.code) {
      case 0:
        return;
      case VmExit.HostPathNotVisible:
        throw new SandboxError(
          SandboxErrorCode.InvalidArgument,
          `the VM cannot see ${mount.hostPath}. Use a path in /Users or another shared path.`,
        );
      case VmExit.AlreadyMounted:
        throw new SandboxError(SandboxErrorCode.MountExists, `mount '${mount.name}' is already attached`);
      case VmExit.WorkloadStale:
        throw new SandboxError(
          SandboxErrorCode.WorkloadStale,
          `the workload of '${agent}' started before its drop zone (for example, after a restart). Restart the workload.`,
        );
      default:
        throw this.fail(`mount '${mount.name}'`, r.stderr);
    }
  }

  /** True if the workload with this PID sees the zone of the agent at `mountTarget` (it does not if it started before the zone). */
  async workloadSees(agent: string, workloadPid: number, mountTarget: string): Promise<boolean> {
    const r = await this.vm.run(SEES_ZONE, [this.zonePath(agent), String(workloadPid), mountTarget]);
    if (r.code === 0) return true;
    if (r.code === VmExit.WorkloadStale) return false;
    throw this.fail('drop zone check', r.stderr);
  }

  async unbind(agent: string, name: string, force = false): Promise<void> {
    const r = await this.vm.run(UNBIND, [`${this.zonePath(agent)}/${name}`, force ? '1' : '0']);
    switch (r.code) {
      case 0:
        return;
      case VmExit.NotMounted:
        throw new SandboxError(SandboxErrorCode.MountNotFound, `mount '${name}' is not attached`);
      case VmExit.Busy:
        throw new SandboxError(
          SandboxErrorCode.BackendFailure,
          `mount '${name}' is busy. Use force for a lazy unmount.`,
        );
      default:
        throw this.fail(`unmount '${name}'`, r.stderr);
    }
  }

  async list(agent: string): Promise<ActiveMount[]> {
    const r = await this.vm.run(LIST, [this.zonePath(agent)]);
    if (r.code !== 0) throw this.fail('mount list', r.stderr);
    return parseMountList(r.stdout);
  }

  async remove(agent: string): Promise<void> {
    const r = await this.vm.run(REMOVE_ZONE, [this.zonePath(agent)]);
    if (r.code !== 0) throw this.fail('drop zone removal', r.stderr);
  }

  /** Unmount the drop zone root. Tests use it to simulate a VM restart. */
  async unmountRoot(): Promise<void> {
    const r = await this.vm.run(UNMOUNT_ROOT, [this.config.vmRoot]);
    if (r.code !== 0) throw this.fail('drop zone root unmount', r.stderr);
  }
}

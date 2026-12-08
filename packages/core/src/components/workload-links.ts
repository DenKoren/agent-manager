import { type MountSpec, SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import type { Docker } from '../backend/docker.js';
import { LINK, UNLINK, WorkloadExit } from '../backend/scripts.js';

/**
 * Symbolic links in the workload for "same path" mounts: the mount is at
 * <mount target>/<name>, and a link at the host path points to it. The links
 * are in the container, so they need a running workload, and they are made
 * again after each start (a new container has no links). The methods take the
 * name or ID of one workload container and the mount target of its agent.
 */
export class WorkloadLinks {
  constructor(private readonly docker: Docker) {}

  target(mount: MountSpec, mountTarget: string): string {
    return `${mountTarget}/${mount.name}`;
  }

  async link(container: string, mount: MountSpec, mountTarget: string): Promise<void> {
    const r = await this.docker.exec(
      container,
      ['sh', '-c', LINK, 'sh', this.target(mount, mountTarget), mount.hostPath],
      {
        user: '0',
      },
    );
    if (r.code === WorkloadExit.PathTaken) {
      throw new SandboxError(
        SandboxErrorCode.InvalidArgument,
        `${mount.hostPath} exists in the workload and is not a link. Use a mount without the same path.`,
      );
    }
    if (r.code !== 0) {
      throw new SandboxError(
        SandboxErrorCode.BackendFailure,
        `cannot make the link ${mount.hostPath} in the workload container '${container}': ${r.stderr.trim() || 'unknown error'}`,
      );
    }
  }

  async unlink(container: string, mount: MountSpec, mountTarget: string): Promise<void> {
    await this.docker.exec(
      container,
      ['sh', '-c', UNLINK, 'sh', mount.hostPath, this.target(mount, mountTarget)],
      { user: '0' },
    );
  }
}

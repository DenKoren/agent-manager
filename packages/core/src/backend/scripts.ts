/**
 * Shell scripts that run in the OrbStack VM or in helper containers.
 * They get their data only as positional arguments ("$1", "$@").
 */

/** Exit codes of the VM scripts. */
export const VmExit = {
  HostPathNotVisible: 10,
  AlreadyMounted: 11,
  WorkloadStale: 12,
  NotMounted: 13,
  Busy: 14,
} as const;

/**
 * $1 = drop zone root.
 * Make the root a shared tmpfs. The root is a separate tmpfs, so it has its
 * own peer group and "mountpoint" can find it. (A bind mount of a directory on
 * itself does not work: busybox "mountpoint" cannot find it, and mounts stack.)
 * If the root is not mounted but has entries, Docker made them for workloads
 * that started before the drop zone. Print them as "STALE <name>".
 */
export const SETUP_ROOT = `
R=$1
mkdir -p "$R" || exit 1
if ! mountpoint -q "$R"; then
  for e in $(ls -A "$R"); do echo "STALE $e"; done
  mount -t tmpfs -o mode=755,size=1m agent-manager "$R" || exit 1
fi
mount --make-rshared "$R"
`;

/** $1 = directory. */
export const ENSURE_DIR = `mkdir -p "$1"`;

/**
 * $1 = source, $2 = destination, $3 = 1 for read-only, $4 = drop zone root,
 * $5 = PID of the workload (empty: no check), $6 = mount target in the workload.
 *
 * A read-only remount of the drop zone mount does not change the copy in the
 * workload: the copy stays writable. Thus, for read-only, make a read-only
 * mount in a staging directory first, then bind it into the drop zone. The
 * copy in the workload gets the read-only flag.
 */
export const BIND = `
SRC=$1; DST=$2; RO=$3; R=$4; PID=$5; T=$6
Z=$(dirname "$DST")
if [ -n "$PID" ]; then
  if [ "$(stat -c %d:%i "/proc/$PID/root$T" 2>/dev/null)" != "$(stat -c %d:%i "$Z")" ]; then
    exit ${VmExit.WorkloadStale}
  fi
fi
[ -d "$SRC" ] || exit ${VmExit.HostPathNotVisible}
mountpoint -q "$DST" && exit ${VmExit.AlreadyMounted}
NEW=0
if [ ! -d "$DST" ]; then mkdir "$DST" || exit 1; NEW=1; fi
OK=0
if [ "$RO" = 1 ]; then
  ST=$(mktemp -d "$R/.stage.XXXXXX") || exit 1
  if mount --bind "$SRC" "$ST" && mount --make-private "$ST" \\
    && mount -o remount,bind,ro "$SRC" "$ST" && mount --bind "$ST" "$DST"; then
    OK=1
  fi
  mountpoint -q "$ST" && umount "$ST"
  rmdir "$ST"
else
  mount --bind "$SRC" "$DST" && OK=1
fi
if [ "$OK" != 1 ]; then
  [ "$NEW" = 1 ] && rmdir "$DST"
  exit 1
fi
`;

/**
 * $1 = drop zone of one agent, $2 = PID of the workload, $3 = mount target.
 * Exit 0 if the workload sees the zone at the mount target (same device and inode).
 */
export const SEES_ZONE = `
[ "$(stat -c %d:%i "/proc/$2/root$3" 2>/dev/null)" = "$(stat -c %d:%i "$1" 2>/dev/null)" ] || exit ${VmExit.WorkloadStale}
`;

/** $1 = mount point, $2 = 1 for a lazy unmount. */
export const UNBIND = `
D=$1
mountpoint -q "$D" || exit ${VmExit.NotMounted}
if [ "$2" = 1 ]; then umount -l "$D"; else umount "$D"; fi || exit ${VmExit.Busy}
rmdir "$D"
`;

/**
 * $1 = drop zone of one agent. Print one line for each mount:
 * "<name> TAB <source path> TAB <rw|ro>". Field 4 of mountinfo is the path in
 * the source file system; for the OrbStack "mac" file system, this is the macOS path.
 */
export const LIST = `
[ -d "$1" ] || exit 0
awk -v z="$1/" 'index($5, z) == 1 {
  split($6, o, ","); print substr($5, length(z) + 1) "\\t" $4 "\\t" o[1]
}' /proc/self/mountinfo
`;

/** $1 = drop zone of one agent. Unmount all, then remove the directory. */
export const REMOVE_ZONE = `
Z=$1
[ -d "$Z" ] || exit 0
for d in "$Z"/* "$Z"/.[!.]* "$Z"/..?*; do
  [ -d "$d" ] || continue
  mountpoint -q "$d" && umount -l "$d"
  rmdir "$d"
done
rmdir "$Z"
`;

/** $1 = drop zone root. Unmount the root (used by tests to simulate a VM restart). */
export const UNMOUNT_ROOT = `
mountpoint -q "$1" && umount -l "$1"
exit 0
`;

/**
 * Main process of the proxy container. Environment: PORT, ALLOW_NETS.
 *
 * Firewall: the proxy can connect only to the agent subnet, to loopback (the
 * Docker DNS server) and to public addresses. Private, shared, link-local and
 * reserved ranges are refused, and so is the host computer
 * (host.docker.internal is 0.250.250.254 on OrbStack). All IPv6 is refused.
 * The rules are in the proxy container, which the workload cannot change.
 * The proxy fails to start if it cannot make the rules.
 *
 * gen.sh makes the tinyproxy config from these files in /etc/agent-proxy:
 *   filter    domain patterns of the allowlist,
 *   ports     extra CONNECT ports (the local ports of the forwarders),
 *   internet  not empty: internet mode (all domains, all CONNECT ports,
 *             except the names in "deny").
 * SIGUSR1 makes tinyproxy read the config and the filter again; open
 * connections stay open. (SIGHUP does not read the filter.) tinyproxy drops
 * root after the start.
 */
export const PROXY_MAIN = `
set -e
D=/etc/agent-proxy
mkdir -p $D
touch $D/filter $D/ports $D/internet
printf '%s\\n' host.docker.internal host.orb.internal gateway.docker.internal localhost \\
  '*.localhost' '*.internal' '*.local' > $D/deny
iptables -F OUTPUT
iptables -A OUTPUT -o lo -j ACCEPT
for n in $ALLOW_NETS; do iptables -A OUTPUT -d "$n" -j ACCEPT; done
for r in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 \\
  192.0.0.0/24 192.168.0.0/16 198.18.0.0/15 224.0.0.0/4 240.0.0.0/4; do
  iptables -A OUTPUT -d "$r" -j REJECT
done
if command -v ip6tables >/dev/null; then
  ip6tables -F OUTPUT
  ip6tables -A OUTPUT -o lo -j ACCEPT
  ip6tables -A OUTPUT -j REJECT
fi
cat > $D/gen.sh <<"EOF"
D=/etc/agent-proxy
{
  echo "Port $PORT"
  echo "User tinyproxy"
  echo "Group tinyproxy"
  echo "Timeout 600"
  echo "MaxClients 200"
  echo "LogLevel Connect"
  echo "Allow 127.0.0.1"
  for n in $ALLOW_NETS; do echo "Allow $n"; done
  echo "FilterType fnmatch"
  if [ -s $D/internet ]; then
    echo "FilterDefaultDeny No"
    echo "Filter \\"$D/deny\\""
  else
    echo "ConnectPort 443"
    while read -r p; do [ -n "$p" ] && echo "ConnectPort $p"; done < $D/ports
    echo "FilterDefaultDeny Yes"
    echo "Filter \\"$D/filter\\""
  fi
} > $D/tinyproxy.conf
EOF
sh $D/gen.sh
set +e
exec tinyproxy -d -c $D/tinyproxy.conf
`;

/** Arguments: patterns..., "--", ports..., "--", "1" or "0" (internet mode). Replace all, then reload. */
export const PROXY_APPLY = `
D=/etc/agent-proxy
: > $D/filter.new; : > $D/ports.new; : > $D/internet.new
F=$D/filter.new
for x in "$@"; do
  if [ "$x" = "--" ]; then
    if [ "$F" = $D/filter.new ]; then F=$D/ports.new; else F=$D/internet.new; fi
    continue
  fi
  if [ "$F" = $D/internet.new ]; then [ "$x" = 1 ] && echo 1 > $F; continue; fi
  echo "$x" >> $F
done
mv $D/filter.new $D/filter
mv $D/ports.new $D/ports
mv $D/internet.new $D/internet
sh $D/gen.sh && kill -USR1 1
`;

/** Print the filter. */
export const PROXY_READ = `cat /etc/agent-proxy/filter`;

/**
 * Main process of a forwarder. Arguments: "LOCAL_PORT=HOST:PORT"...
 * socat accepts connections only from LISTEN_RANGE (the agent subnet).
 */
export const FORWARDER_MAIN = `
for r in "$@"; do
  socat TCP-LISTEN:"\${r%%=*}",fork,reuseaddr,max-children=100,range="$LISTEN_RANGE" TCP:"\${r#*=}" &
done
wait
`;

/** Arguments: ports. Exit 0 when all ports listen (it waits up to 2 seconds). */
export const FORWARDER_CHECK = `
for i in 1 2 3 4 5 6 7 8 9 10; do
  OK=1
  for p in "$@"; do netstat -ltn | grep -q ":$p " || OK=0; done
  [ $OK = 1 ] && exit 0
  sleep 0.2
done
exit 1
`;

/** Exit codes of the scripts that run in the workload. */
export const WorkloadExit = {
  PathTaken: 20,
} as const;

/**
 * Runs in the workload as root. $1 = target (the mount in the drop zone),
 * $2 = the link path (the host path). Make the parent directories and the
 * symbolic link. An existing link is replaced; a real file or directory is
 * not changed (exit PathTaken).
 */
export const LINK = `
if [ -L "$2" ]; then
  [ "$(readlink "$2")" = "$1" ] && exit 0
  rm "$2" || exit 1
elif [ -e "$2" ]; then
  exit ${WorkloadExit.PathTaken}
fi
mkdir -p "$(dirname "$2")" && ln -s "$1" "$2"
`;

/**
 * Runs in the workload as root. $1 = the link path, $2 = its target. Remove
 * the link only if it points to the target, then the empty parent directories.
 */
export const UNLINK = `
if [ -L "$1" ] && [ "$(readlink "$1")" = "$2" ]; then
  rm "$1"
  rmdir -p "$(dirname "$1")" 2>/dev/null
fi
exit 0
`;

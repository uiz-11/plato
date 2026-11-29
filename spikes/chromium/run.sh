#!/bin/sh
# Samples the container's memory (cgroup v2 memory.current) every 100 ms while each check runs.
CG=/sys/fs/cgroup
mb() { echo $(( $1 / 1048576 )); }
echo "idle container MB: $(mb $(cat $CG/memory.current))"
for c in ${COURSES:-leap-years how-encryption-works}; do
  : > /tmp/s; ( while true; do cat $CG/memory.current >> /tmp/s; sleep 0.1; done ) & P=$!
  s=$(date +%s); npx tsx scripts/course-display-check.ts "$c" | tail -1; kill $P
  echo "$c: $(( $(date +%s) - s ))s, peak MB $(mb $(sort -n /tmp/s | tail -1))"
done
grep -E "^(anon|file|shmem) " $CG/memory.stat

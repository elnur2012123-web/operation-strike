import { DEG, wrapAngle, type UserCmd } from '@os/shared';

/**
 * Server-side anti-cheat HEURISTICS. This is not a complete anti-cheat: it cannot see the client
 * machine. It complements the authoritative design (server-decided hits, visibility culling,
 * input sanitization, speed-hack command budgets) with statistical flags that are logged for review:
 *  - aim snaps: large view-angle jumps within one tick immediately before a kill
 *  - implausible headshot ratios over a meaningful sample
 *  - command flooding (speed-hack attempts)
 * Integration point for a commercial kernel-level solution: `ClientAttestation` (see ARCHITECTURE.md).
 */
export class AntiCheat {
  private last = new Map<number, { yaw: number; pitch: number; tick: number; snaps: number[] }>();
  private stats = new Map<number, { kills: number; hs: number; snapKills: number; maxSnap: number }>();
  onCmd(playerId: number, cmd: UserCmd, tick: number) {
    const l = this.last.get(playerId);
    if (l) {
      const d = Math.hypot(wrapAngle(cmd.yaw - l.yaw), cmd.pitch - l.pitch) / DEG;
      if (d > 40) { l.snaps.push(tick); if (l.snaps.length > 20) l.snaps.shift(); }
      l.yaw = cmd.yaw; l.pitch = cmd.pitch; l.tick = tick;
      const st = this.stat(playerId); st.maxSnap = Math.max(st.maxSnap, d);
    } else this.last.set(playerId, { yaw: cmd.yaw, pitch: cmd.pitch, tick, snaps: [] });
  }
  private stat(id: number) { let s = this.stats.get(id); if (!s) this.stats.set(id, (s = { kills: 0, hs: 0, snapKills: 0, maxSnap: 0 })); return s; }
  onKill(killer: number, hs: boolean, tick: number) {
    const s = this.stat(killer); s.kills++; if (hs) s.hs++;
    const l = this.last.get(killer); if (l && l.snaps.some((t) => tick - t <= 3)) s.snapKills++;
  }
  /** Flags with a human-readable reason; empty when nothing stands out. */
  flags(playerId: number, cmdOverflow: number): string[] {
    const s = this.stat(playerId); const out: string[] = [];
    if (s.kills >= 10 && s.snapKills / s.kills > 0.5) out.push(`aim-snap kills ${s.snapKills}/${s.kills}`);
    if (s.kills >= 20 && s.hs / s.kills > 0.85) out.push(`headshot ratio ${Math.round((s.hs / s.kills) * 100)}% over ${s.kills} kills`);
    if (cmdOverflow > 64 * 5) out.push(`command flooding (${cmdOverflow} excess cmds)`);
    return out;
  }
}

import { socialClient } from './social';
import { session } from './api';
import { audio } from '../audio/audio';
import { settings } from '../settings';

interface Peer { pc: RTCPeerConnection; gain: GainNode | null; analyser: AnalyserNode | null; el: HTMLAudioElement; name: string }

/**
 * Team / party voice chat over a WebRTC mesh. Signaling goes through the social WebSocket and the
 * server only relays offers between party members or same-team players in the same match.
 * Push-to-talk (default V) or open mic; per-peer gain enables proximity voice in-game.
 */
export class VoiceChat {
  private peers = new Map<string, Peer>(); private stream: MediaStream | null = null; private off: (() => void) | null = null;
  talking = false; active = false;
  async start(peerIds: string[], names: Record<string, string>) {
    if (settings.voiceMode === 'off' || !session.user || !navigator.mediaDevices?.getUserMedia) return;
    try { this.stream ??= await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch { console.warn('[voice] microphone unavailable'); return; }
    this.active = true; this.setTalking(settings.voiceMode === 'open');
    this.off ??= socialClient.on('rtc', (m) => this.onSignal(m.from, m.fromName, m.data));
    for (const id of peerIds) if (id !== session.user.id && !this.peers.has(id) && session.user.id < id) this.connect(id, names[id] ?? '?', true);
  }
  private connect(id: string, name: string, initiator: boolean): Peer {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    const el = new Audio(); el.autoplay = true;
    const peer: Peer = { pc, gain: null, analyser: null, el, name };
    this.peers.set(id, peer);
    this.stream?.getTracks().forEach((t) => pc.addTrack(t, this.stream!));
    pc.onicecandidate = (e) => { if (e.candidate) socialClient.send({ t: 'rtc', to: id, data: { ice: e.candidate } }); };
    pc.ontrack = (e) => {
      const ctx = audio.ctx; const out = audio.voiceOut;
      if (ctx && out) {
        const src = ctx.createMediaStreamSource(e.streams[0]); const g = ctx.createGain(); const an = ctx.createAnalyser(); an.fftSize = 256;
        src.connect(an); an.connect(g); g.connect(out); peer.gain = g; peer.analyser = an; el.srcObject = e.streams[0]; el.muted = true; // routed through WebAudio
      } else el.srcObject = e.streams[0];
    };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.drop(id); };
    if (initiator) pc.createOffer().then((o) => pc.setLocalDescription(o)).then(() => socialClient.send({ t: 'rtc', to: id, data: { sdp: pc.localDescription } }));
    return peer;
  }
  private async onSignal(from: string, name: string, data: any) {
    if (!this.active) return;
    let p = this.peers.get(from);
    if (data.sdp) {
      if (data.sdp.type === 'offer') { p ??= this.connect(from, name, false); await p.pc.setRemoteDescription(data.sdp); const a = await p.pc.createAnswer(); await p.pc.setLocalDescription(a); socialClient.send({ t: 'rtc', to: from, data: { sdp: p.pc.localDescription } }); }
      else if (p) await p.pc.setRemoteDescription(data.sdp);
    } else if (data.ice && p) { try { await p.pc.addIceCandidate(data.ice); } catch { /* late candidate */ } }
  }
  setTalking(on: boolean) { this.talking = on; this.stream?.getAudioTracks().forEach((t) => (t.enabled = on)); }
  /** 0..1 volume per peer (proximity) */
  setVolume(id: string, v: number) { const p = this.peers.get(id); if (p?.gain) p.gain.gain.value = v * settings.volume.voice; }
  speaking(): string[] {
    const out: string[] = []; const buf = new Uint8Array(128);
    for (const p of this.peers.values()) { if (!p.analyser) continue; p.analyser.getByteFrequencyData(buf); if (buf.reduce((a, b) => a + b, 0) / buf.length > 18) out.push(p.name); }
    return out;
  }
  private drop(id: string) { const p = this.peers.get(id); if (!p) return; p.pc.close(); p.gain?.disconnect(); this.peers.delete(id); }
  stop() { for (const id of [...this.peers.keys()]) this.drop(id); this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; this.off?.(); this.off = null; this.active = false; }
}
export const voice = new VoiceChat();

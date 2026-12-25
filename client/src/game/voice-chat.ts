// Peer-to-peer WebRTC mesh voice chat signaled over the room WebSocket.
// Zero audio passes through Cloudflare Workers; starts muted/off until user joins voice.

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
];

export interface VoicePeerState {
  playerId: string;
  active: boolean;
  muted: boolean;
}

export interface VoiceCallbacks {
  send: (payload: unknown) => boolean;
  onStatusChange: () => void;
  onSpeakingChange: (speakingIds: Set<string>) => void;
  onNotice: (msg: string, kind: 'error' | 'info') => void;
}

export class VoiceChat {
  private myPlayerId = '';
  private active = false;
  private muted = true;
  private localStream: MediaStream | null = null;
  private peers = new Map<string, RTCPeerConnection>();
  private audioEls = new Map<string, HTMLAudioElement>();
  private audioHost: HTMLElement;
  private voiceRoster = new Map<string, VoicePeerState>();
  private audioCtx: AudioContext | null = null;
  private analysers = new Map<string, { analyser: AnalyserNode; data: Uint8Array<ArrayBuffer> }>();
  private meterTimer: number | null = null;
  private speakingIds = new Set<string>();
  private cb: VoiceCallbacks;

  constructor(callbacks: VoiceCallbacks) {
    this.cb = callbacks;
    this.audioHost = document.createElement('div');
    this.audioHost.hidden = true;
    document.body.appendChild(this.audioHost);
  }

  public isActive(): boolean {
    return this.active;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getPeerStates(): Map<string, VoicePeerState> {
    return this.voiceRoster;
  }

  public getSpeakingIds(): Set<string> {
    return this.speakingIds;
  }

  public setIdentity(playerId: string): void {
    this.myPlayerId = playerId;
  }

  public async toggleMic(): Promise<void> {
    if (!this.active) {
      await this.join();
      return;
    }
    this.muted = !this.muted;
    this.localStream?.getAudioTracks().forEach(t => {
      t.enabled = !this.muted;
    });
    this.cb.send({ type: 'voice:state', active: true, muted: this.muted });
    this.cb.onStatusChange();
  }

  public async join(): Promise<void> {
    if (this.active) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      this.cb.onNotice('Voice unavailable on this browser', 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      this.localStream = stream;
      this.active = true;
      this.muted = false;
      this.attachAnalyser(this.myPlayerId || 'me', stream);
      this.startMeterLoop();
      this.cb.send({ type: 'voice:state', active: true, muted: false });
      this.cb.onStatusChange();
      this.syncConnections();
    } catch {
      this.cb.onNotice('Microphone permission denied', 'error');
    }
  }

  public updateRoster(list: VoicePeerState[]): void {
    this.voiceRoster.clear();
    for (const item of list) {
      this.voiceRoster.set(item.playerId, item);
    }
    this.syncConnections();
    this.cb.onStatusChange();
  }

  private syncConnections(): void {
    if (!this.active || !this.myPlayerId) return;
    const wanted = new Set<string>();
    for (const [pid, state] of this.voiceRoster.entries()) {
      if (state.active && pid !== this.myPlayerId) wanted.add(pid);
    }

    for (const pid of Array.from(this.peers.keys())) {
      if (!wanted.has(pid)) this.closePeer(pid);
    }

    for (const pid of wanted) {
      if (!this.peers.has(pid)) {
        const isOfferer = this.myPlayerId.localeCompare(pid) < 0;
        this.ensurePeer(pid, isOfferer);
      }
    }
  }

  private ensurePeer(peerId: string, initiateOffer: boolean): RTCPeerConnection {
    const existing = this.peers.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.peers.set(peerId, pc);

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onicecandidate = ev => {
      if (ev.candidate) {
        this.cb.send({
          type: 'rtc:signal',
          toPlayerId: peerId,
          signal: { candidate: ev.candidate.toJSON() as Record<string, unknown> },
        });
      }
    };

    pc.ontrack = ev => {
      const stream = ev.streams[0] || new MediaStream([ev.track]);
      let el = this.audioEls.get(peerId);
      if (!el) {
        el = document.createElement('audio');
        el.autoplay = true;
        el.setAttribute('playsinline', '');
        this.audioHost.appendChild(el);
        this.audioEls.set(peerId, el);
      }
      el.srcObject = stream;
      el.play().catch(() => {
        this.cb.onNotice('Tap anywhere to play voice audio', 'info');
      });
      this.attachAnalyser(peerId, stream);
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.closePeer(peerId);
      }
    };

    if (initiateOffer) {
      pc.createOffer()
        .then(offer => pc.setLocalDescription(offer))
        .then(() => {
          if (pc.localDescription) {
            this.cb.send({
              type: 'rtc:signal',
              toPlayerId: peerId,
              signal: { sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } },
            });
          }
        })
        .catch(() => {});
    }

    return pc;
  }

  public async handleSignal(
    fromPlayerId: string,
    signal: { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit | null }
  ): Promise<void> {
    if (!this.active || !fromPlayerId || fromPlayerId === this.myPlayerId) return;
    const pc = this.ensurePeer(fromPlayerId, false);
    try {
      if (signal.sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        if (signal.sdp.type === 'offer') {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          if (pc.localDescription) {
            this.cb.send({
              type: 'rtc:signal',
              toPlayerId: fromPlayerId,
              signal: { sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } },
            });
          }
        }
      } else if (signal.candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
      }
    } catch {
      // Ignore stale ICE / SDP renegotiation races
    }
  }

  private attachAnalyser(id: string, stream: MediaStream): void {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!this.audioCtx) this.audioCtx = new AudioCtx();
      if (this.audioCtx.state === 'suspended') this.audioCtx.resume().catch(() => {});
      const src = this.audioCtx.createMediaStreamSource(stream);
      const analyser = this.audioCtx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      this.analysers.set(id, { analyser, data: new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount)) });
    } catch {
      // ignore analyser errors
    }
  }

  private startMeterLoop(): void {
    if (this.meterTimer !== null) return;
    this.meterTimer = window.setInterval(() => {
      const next = new Set<string>();
      for (const [id, entry] of this.analysers.entries()) {
        if ((id === this.myPlayerId || id === 'me') && this.muted) continue;
        const peerState = this.voiceRoster.get(id);
        if (id !== this.myPlayerId && peerState?.muted) continue;
        entry.analyser.getByteFrequencyData(entry.data);
        let sum = 0;
        for (let i = 0; i < entry.data.length; i++) sum += entry.data[i];
        const avg = sum / entry.data.length;
        if (avg > 14) next.add(id);
      }
      if (next.size !== this.speakingIds.size || Array.from(next).some(id => !this.speakingIds.has(id))) {
        this.speakingIds = next;
        this.cb.onSpeakingChange(next);
      }
    }, 180);
  }

  private closePeer(peerId: string): void {
    const pc = this.peers.get(peerId);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      try {
        pc.close();
      } catch {
        // ignore
      }
      this.peers.delete(peerId);
    }
    const el = this.audioEls.get(peerId);
    if (el) {
      el.srcObject = null;
      el.remove();
      this.audioEls.delete(peerId);
    }
    this.analysers.delete(peerId);
  }

  public leave(notifyServer = true): void {
    const wasActive = this.active;
    this.active = false;
    this.muted = true;
    if (this.meterTimer !== null) {
      clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
    for (const pid of Array.from(this.peers.keys())) {
      this.closePeer(pid);
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach(t => t.stop());
      this.localStream = null;
    }
    this.analysers.clear();
    this.speakingIds.clear();
    if (wasActive && notifyServer) {
      this.cb.send({ type: 'voice:state', active: false, muted: true });
    }
    this.cb.onSpeakingChange(this.speakingIds);
    this.cb.onStatusChange();
  }

  public dispose(): void {
    this.leave(false);
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.audioHost.remove();
  }
}

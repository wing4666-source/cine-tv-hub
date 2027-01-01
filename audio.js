/* ============================================================
   MovieHub TV — 自動シネマサウンドエンジン
   - TOHOシネマズ / IMAX風のクリーンな劇場バランス処理
   - 人の声・セリフを前に出したクリアなEQ設計
   - 音割れ・歪みを防ぐ DynamicsCompressor リミッター
   - 余計な環境音・ノイズ・疑似歓声は一切追加しない
   - ブラウザのCORS制約に準拠：CORS許可動画およびローカル動画のみ適用
   ============================================================ */

(function (global) {
  'use strict';

  const PRESETS = {
    cinema: {
      id: 'cinema',
      label: 'シネマ標準（自動）',
      desc: '劇場バランスの低音とクリアなセリフを両立',
      hpHz: 28,
      lowGain: 4.0,
      lowHz: 72,
      mudGain: -1.8,
      mudHz: 285,
      vocalGain: 3.0,
      vocalHz: 2650,
      airGain: 1.8,
      airHz: 8500,
      compThreshold: -14,
      compRatio: 3.2,
      makeup: 1.08
    },
    imax: {
      id: 'imax',
      label: '迫力IMAX風',
      desc: '重低音の厚みとアタックを強化しつつセリフを前に保持',
      hpHz: 24,
      lowGain: 6.2,
      lowHz: 65,
      mudGain: -2.4,
      mudHz: 260,
      vocalGain: 3.6,
      vocalHz: 2800,
      airGain: 2.2,
      airHz: 9200,
      compThreshold: -16,
      compRatio: 4.0,
      makeup: 1.12
    },
    dialogue: {
      id: 'dialogue',
      label: 'セリフ重視（夜間）',
      desc: '爆発音を抑えて日本語のセリフやナレーションを聴きやすく調整',
      hpHz: 65,
      lowGain: -2.0,
      lowHz: 90,
      mudGain: -2.2,
      mudHz: 300,
      vocalGain: 4.8,
      vocalHz: 2400,
      airGain: 1.5,
      airHz: 7800,
      compThreshold: -22,
      compRatio: 5.5,
      makeup: 1.18
    },
    bypass: {
      id: 'bypass',
      label: '原音スルー',
      desc: 'EQ・コンプレッサーを通さず原音のまま再生',
      hpHz: 10,
      lowGain: 0,
      lowHz: 72,
      mudGain: 0,
      mudHz: 285,
      vocalGain: 0,
      vocalHz: 2650,
      airGain: 0,
      airHz: 8500,
      compThreshold: -1,
      compRatio: 1,
      makeup: 1.0
    }
  };

  class CinemaAudioEngine {
    constructor() {
      this.ctx = null;
      this.mediaEl = null;
      this.sourceNode = null;
      this.nodes = null;
      this.connected = false;
      this.activePreset = localStorage.getItem('mhtv_audio_preset') || 'cinema';
      if (!PRESETS[this.activePreset]) this.activePreset = 'cinema';
    }

    getPresets() {
      return Object.values(PRESETS);
    }

    getPreset() {
      return this.activePreset;
    }

    getPresetInfo(id) {
      return PRESETS[id || this.activePreset] || PRESETS.cinema;
    }

    /**
     * CORS許可済みの <video> 要素に対して一度だけ Web Audio チェーンを接続する。
     * 接続後に要素の crossOrigin 属性を変更せず、再利用する。
     */
    attach(videoEl) {
      if (!videoEl) return false;
      if (this.connected && this.mediaEl === videoEl) {
        this.resume();
        this.applyPreset(this.activePreset);
        return true;
      }
      if (this.connected) {
        // すでに別要素へ接続済みの場合は二重作成を避ける
        return this.mediaEl === videoEl;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;

      try {
        this.ctx = new AudioCtx();
        this.mediaEl = videoEl;
        this.sourceNode = this.ctx.createMediaElementSource(videoEl);

        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.Q.value = 0.7;

        const low = this.ctx.createBiquadFilter();
        low.type = 'lowshelf';

        const mud = this.ctx.createBiquadFilter();
        mud.type = 'peaking';
        mud.Q.value = 1.1;

        const vocal = this.ctx.createBiquadFilter();
        vocal.type = 'peaking';
        vocal.Q.value = 0.95;

        const air = this.ctx.createBiquadFilter();
        air.type = 'highshelf';

        const comp = this.ctx.createDynamicsCompressor();
        comp.knee.value = 18;
        comp.attack.value = 0.008;
        comp.release.value = 0.16;

        const makeup = this.ctx.createGain();
        const limiter = this.ctx.createDynamicsCompressor();
        limiter.threshold.value = -1.2;
        limiter.knee.value = 2;
        limiter.ratio.value = 20;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.08;

        this.sourceNode
          .connect(hp)
          .connect(low)
          .connect(mud)
          .connect(vocal)
          .connect(air)
          .connect(comp)
          .connect(makeup)
          .connect(limiter)
          .connect(this.ctx.destination);

        this.nodes = { hp, low, mud, vocal, air, comp, makeup, limiter };
        this.connected = true;
        this.applyPreset(this.activePreset);
        return true;
      } catch (err) {
        console.warn('CinemaAudioEngine attach skipped:', err);
        return false;
      }
    }

    resume() {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => null);
      }
    }

    applyPreset(id) {
      const p = PRESETS[id] || PRESETS.cinema;
      this.activePreset = p.id;
      try {
        localStorage.setItem('mhtv_audio_preset', p.id);
      } catch (_) {}

      if (!this.nodes || !this.ctx) return;
      const now = this.ctx.currentTime;
      const smooth = 0.08;

      this.nodes.hp.frequency.setTargetAtTime(p.hpHz, now, smooth);
      this.nodes.low.frequency.setTargetAtTime(p.lowHz, now, smooth);
      this.nodes.low.gain.setTargetAtTime(p.lowGain, now, smooth);
      this.nodes.mud.frequency.setTargetAtTime(p.mudHz, now, smooth);
      this.nodes.mud.gain.setTargetAtTime(p.mudGain, now, smooth);
      this.nodes.vocal.frequency.setTargetAtTime(p.vocalHz, now, smooth);
      this.nodes.vocal.gain.setTargetAtTime(p.vocalGain, now, smooth);
      this.nodes.air.frequency.setTargetAtTime(p.airHz, now, smooth);
      this.nodes.air.gain.setTargetAtTime(p.airGain, now, smooth);
      this.nodes.comp.threshold.setTargetAtTime(p.compThreshold, now, smooth);
      this.nodes.comp.ratio.setTargetAtTime(p.compRatio, now, smooth);
      this.nodes.makeup.gain.setTargetAtTime(p.makeup, now, smooth);
    }
  }

  global.CinemaAudioEngine = new CinemaAudioEngine();
})(window);

// In-memory input to hls.js's TS demuxer only. Seoul's AVC feed sometimes puts
// multiple pictures behind one PES timestamp, even though each is a separate
// decoding unit. Keep the original compressed pictures and the segment clock.
// Port of the app's assets/cctv/seoul_hls.js. Only loaded for Seoul streams.
export function seoulLoader(Base, media) {
  const packet = 188;
  const maxPictures = 4096; // Bound the entire segment, including packed pictures.
  const pidAt = (bytes, i) => ((bytes[i + 1] & 31) << 8) | bytes[i + 2];
  const stamp = (s, i) =>
    (s[i] & 14) * 536870912 +
    s[i + 1] * 4194304 +
    (s[i + 2] & 254) * 16384 +
    s[i + 3] * 128 +
    (s[i + 4] >> 1);

  function readVideo(src) {
    const video = new Uint8Array(src.length);
    const units = [];
    let pid = -1,
      used = 0,
      counter = 0,
      otherBytes = 0;
    for (let i = 0; i < src.length; i += packet) {
      // Reject transport errors, encryption, and unsupported packet layouts.
      if (src[i] !== 71 || src[i + 1] & 128 || src[i + 3] & 192) return;
      const id = pidAt(src, i);
      if (!(src[i + 3] & 16)) {
        if (id !== pid) otherBytes += packet;
        continue;
      }
      let j = i + 4 + (src[i + 3] & 32 ? 1 + src[i + 4] : 0);
      if (j > i + packet) return;
      const start = src[i + 1] & 64;
      if (
        start &&
        j + 19 <= i + packet &&
        !src[j] &&
        !src[j + 1] &&
        src[j + 2] === 1 &&
        src[j + 3] === 224
      ) {
        if (pid < 0) {
          pid = id;
          counter = src[i + 3] & 15;
        }
        // This feed has no B-frame reordering. Do not rewrite other profiles.
        if (
          id !== pid ||
          (src[j + 7] & 192) !== 192 ||
          src[j + 8] < 10 ||
          stamp(src, j + 9) !== stamp(src, j + 14)
        )
          return;
        const pts = stamp(src, j + 9);
        const last = units[units.length - 1];
        // Large keyframes are split across multiple PES with the same PTS.
        if (!last || last.pts !== pts) {
          if (units.length >= maxPictures || (last && last.pts > pts)) return;
          units.push({ offset: used, pts, packetStart: i });
        }
        j += 9 + src[j + 8];
      } else if (id === pid && start) return;
      if (id !== pid) {
        otherBytes += packet;
        continue;
      }
      if (j > i + packet) return;
      video.set(src.subarray(j, i + packet), used);
      used += i + packet - j;
    }
    if (units.length) return { video, units, pid, used, counter, otherBytes };
  }

  function splitPictures({ video, units, used }, nextPts) {
    const frames = [];
    let changed = false;
    for (let n = 0; n < units.length; n++) {
      const { offset, pts } = units[n];
      const end = units[n + 1]?.offset ?? used;
      const parts = [offset];
      let seen = false, prefix = -1;
      for (let j = offset; j + 4 < end; j++) {
        if (video[j] || video[j + 1] || video[j + 2] !== 1) continue;
        const type = video[j + 3] & 31;
        const start = j > offset && !video[j - 1] ? j - 1 : j;
        // A packed picture often starts with SPS/PPS or SEI. Keep these
        // after its delimiter, not attached to the previous picture.
        if (seen && prefix < 0 && type >= 6 && type <= 9) prefix = start;
        if (type !== 1 && type !== 5) continue;
        // first_mb_in_slice = 0. Additional slices belong to this picture.
        if (video[j + 4] & 128) {
          if (seen) {
            // Cheonggye can pack seven or more. A per-PES limit of six
            // caused even the other pictures in that segment to pass unsplit.
            if (frames.length + parts.length >= maxPictures) return;
            parts.push(prefix >= 0 ? prefix : start);
          }
          seen = true;
        }
        prefix = -1;
      }
      if (!seen || frames.length + parts.length > maxPictures) return;
      // Subdivide only the affected interval. At the very end use 30 fps
      // in the 90 kHz timebase when the next timestamp is unavailable.
      const next = units[n + 1]?.pts ?? nextPts;
      const span = next == null ? 3000 * parts.length : next - pts;
      if (span < parts.length) return;
      if (parts.length > 1) changed = true;
      parts.forEach((pos, k) =>
        frames.push({
          pos,
          end: parts[k + 1] ?? end,
          pts: pts + Math.floor((k * span) / parts.length),
          // Do not add a second access unit delimiter if one is present.
          insert: k > 0 && (video[pos + (video[pos + 2] === 1 ? 3 : 4)] & 31) !== 9,
        }),
      );
    }
    if (changed) return frames;
  }

  function repack(src, stream, frames) {
    const { pid, video } = stream;
    let { counter, otherBytes } = stream;
    const headerSize = (f) => (f.insert ? 20 : 14); // PES plus optional AVC delimiter
    let total = otherBytes;
    for (const f of frames)
      total += packet * Math.ceil((headerSize(f) + f.end - f.pos) / 184);
    const out = new Uint8Array(total);
    let p = 0;
    // PAT/PMT and timed metadata pass through unchanged.
    for (let i = 0; i < src.length; i += packet) {
      if (pidAt(src, i) === pid) continue;
      out.set(src.subarray(i, i + packet), p);
      p += packet;
    }
    for (const f of frames) {
      const { pos, end, pts, insert } = f;
      let cursor = pos;
      while (cursor < end) {
        const first = cursor === pos;
        const header = first ? headerSize(f) : 0;
        const bytes = Math.min(184, end - cursor + header);
        const pad = 184 - bytes;
        out[p++] = 71;
        out[p++] = (pid >> 8) | (first ? 64 : 0);
        out[p++] = pid;
        out[p++] = (pad ? 48 : 16) | (counter++ & 15);
        if (pad) {
          out[p] = pad - 1;
          if (pad > 2) out.fill(255, p + 2, p + pad);
          p += pad;
        }
        if (first) {
          // Unbounded video PES, PTS only. Preserve all 33 timestamp bits.
          out.set(
            [
              0,
              0,
              1,
              224,
              0,
              0,
              132,
              128,
              5,
              33 | (Math.floor(pts / 536870912) & 14),
              pts >>> 22,
              ((pts >>> 14) & 254) | 1,
              pts >>> 7,
              ((pts << 1) & 254) | 1,
            ],
            p,
          );
          p += 14;
          if (insert) {
            out.set([0, 0, 0, 1, 9, 240], p);
            p += 6;
          }
        }
        const count = bytes - header;
        out.set(video.subarray(cursor, cursor + count), p);
        p += count;
        cursor += count;
      }
    }
    return p === total ? out.buffer : src.buffer;
  }

  function normalize(data,nextPts) {
    if (
      !(data instanceof ArrayBuffer) ||
      !data.byteLength ||
      data.byteLength % packet ||
      data.byteLength > 16 * 1024 * 1024
    )
      return data;
    const src = new Uint8Array(data);
    const stream = readVideo(src);
    const frames = stream && splitPictures(stream,nextPts);
    return frames ? repack(src, stream, frames) : data;
  }

  return class extends Base {
    load(context, config, callbacks) {
      // On Android, remuxing at arbitrary network boundaries can lose
      // pictures up to the next keyframe. Keep progressive startup, but
      // batch the remaining bytes while playback has a continuous reserve.
      const hasReserve = () => {
        if (!media) return false;
        const {buffered,currentTime}=media;
        for (let i=0;i<buffered.length;i++) {
          if (buffered.start(i)<=currentTime && buffered.end(i)-currentTime>=5) return true;
        }
        return false;
      };
      const pending=[];
      let pendingBytes=0;
      function collect(data) {
        if (!pendingBytes) return data;
        const combined=new Uint8Array(pendingBytes+data.byteLength);
        let offset=0;
        for (const part of pending) {
          combined.set(new Uint8Array(part),offset);
          offset+=part.byteLength;
        }
        combined.set(new Uint8Array(data),offset);
        pending.length=pendingBytes=0;
        return combined.buffer;
      }
      // FetchLoader delivers arbitrary byte boundaries. Retain the final
      // timestamp group (including any split keyframe) until its successor
      // arrives. hls.js consumes progressive bytes only via onProgress.
      let passthrough = false;
      const handlers = {
        ...callbacks,
        onSuccess(response, stats, ctx, network) {
          if (pendingBytes) callbacks.onProgress(stats,ctx,normalize(collect(new ArrayBuffer(0))),network);
          response.data = normalize(response.data);
          callbacks.onSuccess(response,stats,ctx,network);
        },
      };
      if (callbacks.onProgress) handlers.onProgress = (stats,ctx,data,network) => {
        const emit = bytes=>callbacks.onProgress(stats,ctx,bytes,network);
        if (passthrough) return emit(data);
        if (pendingBytes+data.byteLength<=16*1024*1024 && hasReserve()) {
          pending.push(data);
          pendingBytes+=data.byteLength;
          return;
        }
        // If the network slows, release queued data before the buffer runs out.
        data=collect(data);
        // Unsupported layouts pass through unchanged, with bounded buffering.
        if (data.byteLength > 16*1024*1024) {
          passthrough=true;
          return emit(data);
        }
        const size = data.byteLength - data.byteLength % packet;
        const units = size && readVideo(new Uint8Array(data,0,size))?.units;
        if (!units || units.length<2) {
          if (data.byteLength>1024*1024) {
            passthrough=true;
            return emit(data);
          }
          pending.push(data);
          pendingBytes=data.byteLength;
          return;
        }
        const last=units[units.length-1];
        pending.push(data.slice(last.packetStart));
        pendingBytes=data.byteLength-last.packetStart;
        emit(normalize(data.slice(0,last.packetStart),last.pts));
      };
      // Roughly 1.5 s at the measured 2 Mbit/s. The default 128 KiB
      // starts with only half a second buffered on slower Android devices.
      const settings = callbacks.onProgress && Number.isFinite(config.highWaterMark)
        ? {...config,highWaterMark:Math.max(config.highWaterMark,384*1024)} : config;
      super.load(context,settings,handlers);
    }
  };
}

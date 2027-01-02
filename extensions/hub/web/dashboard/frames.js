// Loaded only for stepping. Use presentation timestamps, not decode order or
// an assumed frame rate (B-frames and variable frame rates are common).
import { Input, MP4, WEBM, EncodedPacketSink, UrlSource } from 'mediabunny';

export function frameReader(src) {
  const input = new Input({
    formats: [MP4, WEBM],
    source: new UrlSource(src, { maxCacheSize: 8 * 1024 * 1024, getRetryDelay: () => null }),
  });
  let sink;
  async function step(seconds, direction, duration) {
    if (!sink) {
      const track = await input.getPrimaryVideoTrack();
      if (!track) throw Error('No video track');
      sink = new EncodedPacketSink(track);
    }
    const at = (t) => sink.getPacket(t, { metadataOnly: true });
    const current = await at(seconds);
    if (!current)
      return Math.max(0, (await sink.getFirstPacket({ metadataOnly: true }))?.timestamp ?? 0);
    if (direction < 0) {
      const previous = await at(current.timestamp - 0.000001);
      return Math.max(0, previous?.timestamp ?? 0);
    }
    // Find the first change of presentation timestamp. Metadata-only reads
    // avoid decoding frames and also work when packet durations are missing.
    let low = current.timestamp,
      high = Math.min(duration, low + Math.max(current.duration, 0.001) + 0.000001);
    let next = await at(high);
    while (next && next.timestamp <= current.timestamp && high < duration) {
      high = Math.min(duration, high + (high - low));
      next = await at(high);
    }
    if (!next || next.timestamp <= current.timestamp) return current.timestamp;
    high = next.timestamp;
    while (high - low > 0.000002) {
      const mid = (low + high) / 2;
      const candidate = await at(mid);
      if (!candidate || candidate.timestamp <= current.timestamp) low = mid;
      else {
        next = candidate;
        high = mid;
      }
    }
    return next.timestamp;
  }
  return { step, dispose: () => input.dispose() };
}

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const timeout = 30 * 60 * 1000;

export async function processMedia(
  input: string,
  output: string,
  thumbnail: string,
  expectedSha256: string,
) {
  if (!/^[a-f0-9]{64}$/.test(expectedSha256))
    throw new Error('INVALID_CHECKSUM');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(input))
    hash.update(chunk as Buffer);
  if (hash.digest('hex') !== expectedSha256)
    throw new Error('CHECKSUM_MISMATCH');

  const probe = await run(
    'ffprobe',
    ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', input],
    { timeout, maxBuffer: 2 * 1024 * 1024 },
  );
  const metadata = JSON.parse(probe.stdout) as {
    format?: { format_name?: string; duration?: string };
    streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
  };
  const formats = metadata.format?.format_name?.split(',') ?? [];
  const duration = Number(metadata.format?.duration);
  const video = metadata.streams?.find(
    (stream) => stream.codec_type === 'video',
  );
  if (
    !formats.some((format) => ['mov', 'mp4', 'webm'].includes(format)) ||
    !video ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > 14400 ||
    !video.width ||
    !video.height ||
    video.width > 3840 ||
    video.height > 2160
  ) {
    throw new Error('INVALID_MEDIA');
  }
  await run(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-i',
      input,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-vf',
      "scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '23',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      output,
    ],
    { timeout, maxBuffer: 1024 * 1024 },
  );
  await run(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-ss',
      String(Math.min(duration * 0.1, 30)),
      '-i',
      input,
      '-frames:v',
      '1',
      thumbnail,
    ],
    { timeout, maxBuffer: 1024 * 1024 },
  );
  return { duration, metadata };
}

import { createHash, randomUUID } from 'node:crypto';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { MultipartStorage } from './multipart-storage';

describe('MultipartStorage (MinIO)', () => {
  const endpoint = process.env.S3_TEST_ENDPOINT ?? 'http://minio:9000';
  const bucket = process.env.S3_BUCKET ?? 'streamtube-videos';
  const credentials = {
    accessKeyId: process.env.MINIO_ROOT_USER ?? 'streamtube-local',
    secretAccessKey:
      process.env.MINIO_ROOT_PASSWORD ?? 'streamtube-local-password',
  };
  const storage = new MultipartStorage(
    bucket,
    endpoint,
    endpoint,
    'us-east-1',
    credentials,
  );
  const client = new S3Client({
    endpoint,
    region: 'us-east-1',
    credentials,
    forcePathStyle: true,
  });
  const key = `tests/${randomUUID()}`;
  let uploadId: string | undefined;
  afterAll(async () => {
    if (uploadId) await storage.abort(key, uploadId).catch(() => undefined);
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    storage.close();
    client.destroy();
  });
  it('uploads a signed part and completes the object', async () => {
    const body = Buffer.from('multipart integration test');
    const checksum = createHash('sha256').update(body).digest('base64');
    uploadId = await storage.initiate(key);
    const url = await storage.signPart(key, uploadId, 1, checksum);
    const response = await fetch(url, {
      method: 'PUT',
      body,
      headers: { 'x-amz-checksum-sha256': checksum },
    });
    expect(response.status).toBe(200);
    const parts = await storage.listParts(key, uploadId);
    expect(parts).toHaveLength(1);
    expect(parts[0].Size).toBe(body.length);
    const etag = response.headers.get('etag');
    expect(etag).toBeTruthy();
    await expect(
      storage.validateParts(key, uploadId, body.length + 1, 5 * 1024 * 1024),
    ).rejects.toThrow();
    const verifiedParts = await storage.validateParts(
      key,
      uploadId,
      body.length,
      5 * 1024 * 1024,
    );
    expect(verifiedParts[0].ETag).toBe(etag);
    await storage.complete(key, uploadId, verifiedParts);
    uploadId = undefined;
    expect((await storage.head(key)).ContentLength).toBe(body.length);
  });
});

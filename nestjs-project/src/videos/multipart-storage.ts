import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  HeadObjectCommand,
  ListPartsCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/** The public endpoint is part of the signature and must never be rewritten. */
export class MultipartStorage {
  private readonly internal: S3Client;
  private readonly publicClient: S3Client;

  constructor(
    private readonly bucket: string,
    internalEndpoint: string,
    publicEndpoint: string,
    region: string,
    credentials: { accessKeyId: string; secretAccessKey: string },
  ) {
    const common = { region, credentials, forcePathStyle: true };
    this.internal = new S3Client({ ...common, endpoint: internalEndpoint });
    this.publicClient = new S3Client({ ...common, endpoint: publicEndpoint });
  }

  async initiate(key: string): Promise<string> {
    const result = await this.internal.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        ChecksumAlgorithm: 'SHA256',
      }),
    );
    if (!result.UploadId)
      throw new Error('Storage did not return an upload ID');
    return result.UploadId;
  }

  async signPart(
    key: string,
    uploadId: string,
    partNumber: number,
    checksum: string,
  ): Promise<string> {
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000)
      throw new RangeError('Invalid part number');
    return getSignedUrl(
      this.publicClient,
      new UploadPartCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
        ChecksumSHA256: checksum,
      }),
      {
        expiresIn: 900,
        unhoistableHeaders: new Set(['x-amz-checksum-sha256']),
      },
    );
  }

  async listParts(key: string, uploadId: string) {
    // Pagination is deliberately returned as provider Part objects, never treated as hashes.
    const result: Array<{
      PartNumber?: number;
      ETag?: string;
      Size?: number;
      ChecksumSHA256?: string;
    }> = [];
    let marker: string | undefined;
    do {
      const page = await this.internal.send(
        new ListPartsCommand({
          Bucket: this.bucket,
          Key: key,
          UploadId: uploadId,
          PartNumberMarker: marker,
        }),
      );
      result.push(...(page.Parts ?? []));
      marker = page.IsTruncated ? page.NextPartNumberMarker : undefined;
      if (page.IsTruncated && !marker)
        throw new Error('Storage returned an invalid continuation marker');
    } while (marker);
    return result;
  }

  /** Validate the provider's actual parts before requesting completion. */
  async validateParts(
    key: string,
    uploadId: string,
    expectedSize: number,
    partSize: number,
  ) {
    if (
      !Number.isSafeInteger(expectedSize) ||
      expectedSize < 1 ||
      expectedSize > 10_000_000_000
    )
      throw new RangeError('Invalid file size');
    if (!Number.isSafeInteger(partSize) || partSize < 5 * 1024 * 1024)
      throw new RangeError('Invalid part size');
    const parts = await this.listParts(key, uploadId);
    const count = Math.ceil(expectedSize / partSize);
    if (parts.length !== count || count > 10000)
      throw new Error('Incomplete multipart upload');
    return parts.map((part, index) => {
      const size =
        index === count - 1 ? expectedSize - index * partSize : partSize;
      if (
        part.PartNumber !== index + 1 ||
        part.Size !== size ||
        !part.ETag ||
        !part.ChecksumSHA256
      ) {
        throw new Error('Multipart part does not match declared upload');
      }
      return {
        PartNumber: part.PartNumber,
        ETag: part.ETag,
        ChecksumSHA256: part.ChecksumSHA256,
      };
    });
  }

  async complete(
    key: string,
    uploadId: string,
    parts: Array<{ PartNumber: number; ETag: string; ChecksumSHA256: string }>,
  ): Promise<void> {
    await this.internal.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        MultipartUpload: { Parts: parts },
      }),
    );
  }

  async head(key: string) {
    return this.internal.send(
      new HeadObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ChecksumMode: 'ENABLED',
      }),
    );
  }

  async abort(key: string, uploadId: string): Promise<void> {
    await this.internal.send(
      new AbortMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
      }),
    );
  }

  close(): void {
    this.internal.destroy();
    this.publicClient.destroy();
  }
}
